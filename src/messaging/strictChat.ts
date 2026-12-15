import type {
  ChatHeader,
  ProjectChatInput,
  ProjectChatResult,
  ProjectionRow,
  TimelineItem,
} from "../envelope";
import { buildChatName, chatHeaderOf, decodeText, MAX_CHAT_NAME_LENGTH } from "../envelope";
import type { ChatRow, MemberRole, OutboxRow, OutboxStatus, RawMessage } from "../storage/types";
import { SYSTEM_SETTINGS } from "../storage/settingsRegistry";

/**
 * Turns a user-visible chat name into a server chat name, the header (ADR-011): control characters
 * become spaces, whitespace runs collapse to single spaces, and the name is clipped to 100 UTF-16
 * units without splitting a surrogate pair. Fewer than 2 remaining characters is an error, because
 * the header would be invalid. `<` and `>` stay: base64url survives the server's sanitising.
 */
export function strictChatName(display: string, header: Pick<ChatHeader, "kind" | "moderation">): string {
  let cleaned = "";
  for (const character of display) {
    const code = character.charCodeAt(0);
    cleaned += code <= 0x1f || code === 0x7f ? " " : character;
  }
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  let clipped = cleaned;
  if (clipped.length > MAX_CHAT_NAME_LENGTH) {
    let end = MAX_CHAT_NAME_LENGTH;
    const last = clipped.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    clipped = clipped.slice(0, end).trim();
  }
  if (clipped.length < 2) {
    throw new Error("Der Name ist zu kurz (mindestens 2 Zeichen).");
  }
  return buildChatName({ ...header, name: clipped });
}

/** One pending event of the outbox, as the UI needs it next to the projected timeline. */
export type PendingEvent = {
  serverId: number;
  clientMessageId: string;
  eventType: string | null;
  status: OutboxStatus;
  lastError: string | null;
  createdAt: number;
};

/**
 * Appends the outbox rows of a strict chat to the projection input as virtual rows of the sender
 * (ADR-007 section 5). The virtual server ids start above every real id, so the projector applies
 * them after the log and the `(author, id)` dedup hides them once the real row arrives. Inputs are
 * not mutated.
 */
export function appendPendingRows(
  rows: ProjectionRow[],
  outbox: readonly OutboxRow[],
  selfUserid: string,
): { rows: ProjectionRow[]; pending: PendingEvent[] } {
  const highest = rows.reduce((max, row) => (Math.max(row.serverId, max)), 0);
  const pendingRows: ProjectionRow[] = [];
  const pending: PendingEvent[] = [];
  outbox.forEach((row, index) => {
    if (row.text === null) return;
    const serverId = highest + 1 + index;
    pendingRows.push({ serverId, author: selfUserid, text: row.text });
    const decoded = decodeText(row.text);
    pending.push({
      serverId,
      clientMessageId: row.clientMessageId,
      eventType: decoded.ok ? decoded.event.type : null,
      status: row.status,
      lastError: row.lastError,
      createdAt: row.createdAt,
    });
  });
  return { rows: [...rows, ...pendingRows], pending };
}

/**
 * Builds the pure projection input of a strict chat (ADR-007 section 6) from stored rows.
 * Participants are the current owner and members; invited users are excluded, because the
 * server only reports them as invited and they cannot have posted yet.
 */
export function toProjectionInput(input: {
  chat: ChatRow;
  members: { userid: string; role: MemberRole }[];
  rows: RawMessage[];
  /** `null` when the caller only needs the timeline (e.g. the chat-list preview) and not the self view. */
  selfUserid: string | null;
  registeredSettings?: Readonly<Record<string, (value: unknown) => boolean>>;
  postChats?: ProjectChatInput["postChats"];
}): ProjectChatInput {
  const registeredSettings = input.registeredSettings ?? Object.fromEntries(
    Object.entries(SYSTEM_SETTINGS).map(([key, entry]) => [key, entry.validate]),
  );
  return {
    chat: {
      id: input.chat.id,
      name: input.chat.name,
      ownerUserid: input.chat.ownerUserid,
      directchat: input.chat.directchat,
      visibility: input.chat.visibility,
    },
    rows: input.rows.map((row) => ({
      serverId: row.id,
      author: row.userid,
      text: row.text,
      ...(row.photoId ? { photoId: row.photoId } : {}),
      ...(row.fileId ? { fileId: row.fileId } : {}),
    })),
    participants: input.members
      .filter((member) => member.role === "owner" || member.role === "member")
      .map((member) => member.userid),
    selfUserid: input.selfUserid,
    registeredSettings,
    postChats: input.postChats,
  };
}

export function postChatsOf(chats: readonly ChatRow[]): NonNullable<ProjectChatInput["postChats"]> {
  const result = new Map<number, { ownerUserid: string | null; kind: ChatHeader["kind"]; gone: boolean }>();
  for (const chat of chats) {
    const header = chatHeaderOf(chat);
    if (header !== null) result.set(chat.id, {
      ownerUserid: chat.ownerUserid,
      kind: header.kind,
      gone: chat.goneAt !== null || (header.kind === "forum-post" && chat.missingSince !== null),
    });
  }
  return result;
}

export function postChatsKey(postChats: ProjectChatInput["postChats"]): string {
  return JSON.stringify([...postChats ?? []].sort(([a], [b]) => a - b));
}

/**
 * The newest timeline item that a reader of the chat actually sees as a message (ADR-007 section 7):
 * kind `message`, not deleted, and not from an outsider. Reactions, edits, system lines, unreadable
 * rows and outsider messages are skipped, so a reaction never becomes the chat-list preview.
 */
export function lastVisibleMessage(projection: ProjectChatResult): TimelineItem | null {
  for (let index = projection.timeline.length - 1; index >= 0; index -= 1) {
    const item = projection.timeline[index];
    if (item.kind !== "message") continue;
    if (item.deleted === true) continue;
    if (item.participation === "outsider") continue;
    return item;
  }
  return null;
}

/**
 * True when the current user's membership interval is not open in the log (ADR-007 section 5):
 * the last system item the user authored is missing or is `left`, and no queued outbox row is a
 * `joined` event. A queued `joined` counts, because it will open the interval as soon as it is
 * sent; enqueueing a second one would only add a duplicate line.
 */
export function needsJoinedEvent(args: {
  projection: ProjectChatResult;
  selfUserid: string;
  outbox: readonly OutboxRow[];
}): boolean {
  const self = args.selfUserid.toLowerCase();
  let last: "joined" | "left" | null = null;
  for (const item of args.projection.timeline) {
    if (item.kind !== "system") continue;
    if (item.systemEvent !== "joined" && item.systemEvent !== "left") continue;
    if (item.author.toLowerCase() !== self) continue;
    last = item.systemEvent;
  }
  if (last === "joined") return false;
  return !args.outbox.some((row) => {
    if (row.text === null) return false;
    const decoded = decodeText(row.text);
    return decoded.ok && decoded.event.type === "joined";
  });
}
