import { decodeText } from "../envelope";
import type { ProjectChatInput, ProjectionRow } from "../envelope";
import type { ChatRow, MemberRole, OutboxRow, OutboxStatus, RawMessage } from "../storage/types";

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
  const highest = rows.reduce((max, row) => (row.serverId > max ? row.serverId : max), 0);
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
  selfUserid: string;
}): ProjectChatInput {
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
    })),
    participants: input.members
      .filter((member) => member.role === "owner" || member.role === "member")
      .map((member) => member.userid),
    selfUserid: input.selfUserid,
  };
}
