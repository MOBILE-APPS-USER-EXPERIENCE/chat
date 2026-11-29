import { projectChat } from "../envelope";
import type { TimelineItem } from "../envelope";
import type { MessageSearchHit } from "../storage/searchMessages";
import type { ChatRow, MemberRole, RawMessage } from "../storage/types";
import { normalizeSearchText } from "../utils/search-text";
import { toProjectionInput } from "./strictChat";

/**
 * Search inside one strict chat (ADR-007). The raw rows are envelopes, so matching them directly
 * would find base64 noise and miss edits, deletes and tags. Instead the chat is projected and the
 * term is matched against the projected text of visible messages and their active tag displays.
 *
 * A hit carries the raw row of the matched item, so the caller can jump to a real server id. Items
 * without a real row (a pending virtual row, or a legacy row that is not in the given rows) are
 * skipped. `term` must already be normalised with `normalizeSearchText`.
 */
export function searchStrictChat(args: {
  chat: ChatRow;
  members: { userid: string; role: MemberRole }[];
  rows: RawMessage[];
  selfUserid: string;
  term: string;
}): MessageSearchHit[] {
  const { chat, members, rows, selfUserid, term } = args;
  if (!term) return [];
  const projection = projectChat(toProjectionInput({ chat, members, rows, selfUserid }));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const hits: MessageSearchHit[] = [];

  for (const item of projection.timeline) {
    if (item.kind !== "message") continue;
    if (item.deleted === true) continue;
    if (item.participation === "outsider") continue;
    const message = rowsById.get(item.serverId);
    if (message === undefined) continue;
    const body = item.text ?? "";
    const tags = tagDisplaysOf(projection.tags, item);
    const matchesText = normalizeSearchText(body).includes(term);
    const matchesTag = tags.some((tag) => normalizeSearchText(tag).includes(term));
    if (!matchesText && !matchesTag) continue;
    hits.push({ chat, message, tags, body });
  }

  return hits.sort((a, b) =>
    (b.message.sentAt ?? b.message.receivedAt) - (a.message.sentAt ?? a.message.receivedAt)
    || b.message.id - a.message.id);
}

/** The active tag display names of one timeline item, keyed like the projector keys them. */
function tagDisplaysOf(
  tags: Record<string, { key: string; display: string }[]>,
  item: TimelineItem,
): string[] {
  const key = item.eventId ?? `m${item.serverId}`;
  return (tags[key] ?? []).map((tag) => tag.display);
}
