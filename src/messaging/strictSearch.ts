import type { ProjectChatResult, TimelineItem } from "../envelope";
import type { MessageSearchHit } from "../storage/searchMessages";
import type { ChatRow, MessageTagRow, RawMessage } from "../storage/types";
import { normalizeSearchText } from "../utils/search-text";

/**
 * Search inside one strict chat (ADR-007). The raw rows are envelopes, so matching them directly
 * would find base64 noise and miss edits, deletes and tags. The caller passes the projection of
 * the chat (built through `projectionMemo`, so a keystroke does not re-project every strict chat)
 * and the chat's `origin = 'event'` tag rows.
 *
 * Text hits come from the projected text of visible messages. Tag hits come from the tag table,
 * not from `projection.tags`: the table is the account-wide copy the projection service writes,
 * so the same rows answer the search in every chat. A tag row is mapped to its message through
 * the projection timeline (event id or `m<serverId>`), so a tag on a deleted message, on an
 * outsider message or on a row that is not in the given rows produces no hit.
 *
 * A hit carries the raw row of the matched item, so the caller can jump to a real server id.
 * `term` must already be normalised with `normalizeSearchText`.
 */
export function searchStrictChat(args: {
  chat: ChatRow;
  projection: ProjectChatResult;
  rows: readonly RawMessage[];
  tags: readonly MessageTagRow[];
  term: string;
}): MessageSearchHit[] {
  const { chat, projection, rows, tags, term } = args;
  if (!term) return [];
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const hits = new Map<number, MessageSearchHit>();

  for (const item of projection.timeline) {
    if (item.kind !== "message") continue;
    if (item.deleted === true) continue;
    if (item.participation === "outsider") continue;
    const message = rowsById.get(item.serverId);
    if (message === undefined) continue;
    const body = item.text ?? "";
    if (!normalizeSearchText(body).includes(term)) continue;
    hits.set(message.id, { chat, message, tags: [], body });
  }

  // The tag rows of the chat, grouped by the message they belong to. Only projected rows count:
  // a `local` row of a chat that became strict is inert legacy data and is not displayed.
  const tagsByMessage = new Map<number, string[]>();
  for (const row of tags) {
    if (row.origin !== "event") continue;
    const messageId = messageIdOfTarget(projection, row.target);
    if (messageId === null) continue;
    const displays = tagsByMessage.get(messageId) ?? [];
    tagsByMessage.set(messageId, displays);
    displays.push(row.display);
  }

  for (const [messageId, displays] of tagsByMessage) {
    const message = rowsById.get(messageId);
    if (message === undefined) continue;
    const item = projection.timeline.find(
      (entry) => entry.kind === "message" && entry.serverId === messageId,
    );
    if (item === undefined || item.deleted === true || item.participation === "outsider") continue;
    const existing = hits.get(messageId);
    if (existing !== undefined) {
      existing.tags = displays;
      continue;
    }
    if (!displays.some((display) => normalizeSearchText(display).includes(term))) continue;
    hits.set(messageId, { chat, message, tags: displays, body: item.text ?? "" });
  }

  return [...hits.values()].sort((a, b) =>
    (b.message.sentAt ?? b.message.receivedAt) - (a.message.sentAt ?? a.message.receivedAt)
    || b.message.id - a.message.id);
}

/**
 * The server id of the message a tag target refers to, or null when the target is not a message
 * of this projection. A target is an event id or `m<serverId>`; the projection knows which
 * timeline item carries which event id.
 */
function messageIdOfTarget(
  projection: ProjectChatResult,
  target: string,
): number | null {
  const legacy = /^m(\d+)$/.exec(target);
  if (legacy !== null) {
    const id = Number(legacy[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  const item = projection.timeline.find(
    (entry): entry is TimelineItem => entry.kind === "message" && entry.eventId === target,
  );
  return item === undefined ? null : item.serverId;
}
