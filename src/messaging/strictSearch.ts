import type { ProjectChatResult } from "../envelope";
import type { ChatRow, MessageTagRow, RawMessage } from "../storage/types";

/**
 * Search inside one chat (ADR-007, ADR-011). The raw rows are envelopes, so matching them
 * directly would find base64 noise and miss edits, deletes and tags. The caller passes the
 * projection of the chat (built through `projectionMemo`, so a keystroke does not re-project
 * every chat) and the tag rows of the chat.
 *
 * Text hits come from the projected text of visible messages. Tag hits come from the tag table,
 * not from `projection.tags`: the table is the account-wide copy the projection service writes,
 * so the same rows answer the search in every chat. A tag row is mapped to its message through
 * the projection timeline (event id), so a tag on a deleted message or on an outsider message
 * produces no hit.
 *
 * A hit carries the raw row of the matched item, so the caller can jump to a real server id.
 * `term` must already be normalised with `normalizeSearchText`.
 */
import { normalizeSearchText } from "../utils/search-text";
import { messageSummary } from "./messageAttachments";

export type MessageSearchHit = {
  chat: ChatRow;
  message: RawMessage;
  tags: string[];
  /** The projected text the hit matched. */
  body: string;
};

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
  const itemsByEventId = new Map(
    projection.timeline
      .filter((item) => item.kind === "message" && item.eventId !== null)
      .map((item) => [item.eventId as string, item]),
  );
  const hits = new Map<number, MessageSearchHit>();

  for (const item of projection.timeline) {
    if (item.kind !== "message") continue;
    if (item.deleted === true) continue;
    if (item.participation === "outsider") continue;
    const message = rowsById.get(item.serverId);
    if (message === undefined) continue;
    const body = [item.text, ...(item.attachments?.map(({ name }) => name) ?? [])].filter(Boolean).join(" ");
    if (!normalizeSearchText(body).includes(term)) continue;
    hits.set(message.id, { chat, message, tags: [], body });
  }

  const tagsByMessage = new Map<number, string[]>();
  for (const row of tags) {
    const item = itemsByEventId.get(row.target);
    if (item === undefined) continue;
    const displays = tagsByMessage.get(item.serverId) ?? [];
    tagsByMessage.set(item.serverId, displays);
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
    hits.set(messageId, { chat, message, tags: displays, body: messageSummary(item) });
  }

  return [...hits.values()].sort((a, b) =>
    (b.message.sentAt ?? b.message.receivedAt) - (a.message.sentAt ?? a.message.receivedAt)
    || b.message.id - a.message.id);
}
