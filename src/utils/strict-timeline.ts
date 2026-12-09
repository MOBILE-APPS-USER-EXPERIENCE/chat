import type { OutsiderGroup, ProjectChatResult, TimelineItem } from "../envelope";
import { tagKey } from "../envelope";
import { messageSummary } from "../messaging/messageAttachments";
import type { ProfileRow } from "../storage/types";

/** One chip per distinct emoji of a message. */
export type ReactionSummary = { emoji: string; count: number; mine: boolean };

export type StrictEntry =
  | { kind: "item"; item: TimelineItem; time: number }
  | { kind: "outsider"; group: OutsiderGroup; items: TimelineItem[]; time: number }
  | { kind: "day"; text: string; time: number }
  | { kind: "unread"; serverId: number; time: number };

/**
 * Turns the ascending projection timeline into the newest-first list the inverted FlatList needs.
 * Consecutive outsider messages of one group collapse into a single entry, and day separators are
 * inserted between entries of different days (same rule as the foreign message list).
 */
export function buildStrictEntries(
  timeline: readonly TimelineItem[],
  times: Readonly<Record<number, number>>,
  unreadBoundaryServerId: number | null = null,
): StrictEntry[] {
  const collapsed: StrictEntry[] = [];
  for (const item of [...timeline].reverse()) {
    const time = times[item.serverId] ?? 0;
    const group = item.outsiderGroup;
    if (group === undefined) {
      collapsed.push({ kind: "item", item, time });
      continue;
    }
    const previous = collapsed[collapsed.length - 1];
    if (previous !== undefined && previous.kind === "outsider" && previous.group.id === group.id) {
      previous.items.push(item);
      continue;
    }
    collapsed.push({ kind: "outsider", group, items: [item], time });
  }

  const withSeparators: StrictEntry[] = [];
  collapsed.forEach((entry, index) => {
    withSeparators.push(entry);
    const older = collapsed[index + 1];
    if (older === undefined || new Date(entry.time).toDateString() !== new Date(older.time).toDateString()) {
      withSeparators.push({ kind: "day", text: new Date(entry.time).toLocaleDateString(), time: entry.time });
    }
  });

  if (unreadBoundaryServerId !== null) {
    // Entries are newest-first for the inverted list, so this renders before the boundary.
    const boundaryIndex = withSeparators.findIndex((entry) =>
      entry.kind === "item" &&
      entry.item.kind === "message" &&
      entry.item.serverId === unreadBoundaryServerId
    );
    const boundary = withSeparators[boundaryIndex];
    if (boundary?.kind === "item") {
      withSeparators.splice(boundaryIndex + 1, 0, {
        kind: "unread",
        serverId: unreadBoundaryServerId,
        time: boundary.time,
      });
    }
  }
  return withSeparators;
}

/**
 * Stable list key of one entry. A pending virtual item and the real row it becomes carry the same
 * author and event id, so the key survives the switch from pending to confirmed and the bubble is
 * not remounted. A plain or legacy row has no event id and falls back to its server id.
 */
export function strictEntryKey(entry: StrictEntry): string {
  if (entry.kind === "day") return `day-${entry.text}`;
  if (entry.kind === "unread") return `unread-${entry.serverId}`;
  if (entry.kind === "outsider") return `o-${entry.group.id}`;
  const { item } = entry;
  return item.eventId === null
    ? `s-${item.serverId}`
    : `e-${item.author.toLowerCase()}-${item.eventId}`;
}

/** Nickname, else fullname, else the userid. */
export function profileName(
  userid: string,
  profiles: readonly ProfileRow[],
): string {
  const profile = profiles.find(
    (row) => row.userid.toLowerCase() === userid.toLowerCase(),
  );
  return profile?.nickname?.trim() || profile?.fullname?.trim() || userid;
}

/** The reference of a message item: its event id. Only message items are ever referenced. */
export function strictTarget(item: TimelineItem): string {
  return item.eventId ?? "";
}

/** Reaction chips of one target, one entry per distinct emoji, sorted by emoji. */
export function reactionSummaries(
  projection: ProjectChatResult,
  key: string,
  selfUserid: string,
): ReactionSummary[] {
  const byEmoji = projection.reactions[key];
  if (byEmoji === undefined) return [];
  const self = selfUserid.toLowerCase();
  return Object.entries(byEmoji)
    .map(([emoji, authors]) => ({
      emoji,
      count: authors.length,
      mine: authors.some((author) => author.toLowerCase() === self),
    }))
    .sort((left, right) =>
      left.emoji < right.emoji ? -1 : left.emoji > right.emoji ? 1 : 0,
    );
}

/** The active tag display names of one target. */
export function tagDisplays(
  projection: ProjectChatResult,
  key: string,
): string[] {
  const tags = projection.tags[key];
  return tags === undefined ? [] : tags.map((tag) => tag.display);
}

/** The distinct tag display names of the whole chat, sorted for German. */
export function projectionTagList(projection: ProjectChatResult): string[] {
  const byKey = new Map<string, string>();
  for (const tags of Object.values(projection.tags)) {
    for (const tag of tags) {
      if (!byKey.has(tag.key)) byKey.set(tag.key, tag.display);
    }
  }
  return [...byKey.values()].sort((left, right) => left.localeCompare(right, "de"));
}

/**
 * The timeline items that carry the given tag, read from the live projection (ADR-007). The tag
 * filter of a strict chat works on the projection, not on the tag table: the table is a copy that
 * lags behind the pending overlay, and the chat screen already holds the projection.
 *
 * `tag` is a display name; it is compared by `tagKey`, so the spelling of the filter chip does not
 * have to match the spelling of the event. A null tag returns every item.
 */
export function filterTimelineByTag(
  projection: ProjectChatResult,
  tag: string | null,
): TimelineItem[] {
  if (tag === null) return projection.timeline;
  const key = tagKey(tag);
  return projection.timeline.filter((item) =>
    (projection.tags[strictTarget(item)] ?? []).some(
      (entry) => entry.key === key,
    ),
  );
}

/** Longest quote shown above a bubble, in UTF-16 units. */
export const QUOTE_PREVIEW_LENGTH = 80;

/**
 * The single-line quote of a referenced message, clipped to about 80 units. A deleted target
 * shows "Nachricht gelöscht", a target that is not in the timeline "Nachricht nicht verfügbar".
 */
export function replyQuoteText(
  timeline: readonly TimelineItem[],
  reference: string,
): string {
  const target = timeline.find(
    (item) => item.kind === "message" && strictTarget(item) === reference,
  );
  if (target === undefined) return "Nachricht nicht verfügbar";
  if (target.deleted === true) return "Nachricht gelöscht";
  const singleLine = messageSummary(target).replace(/\s+/g, " ").trim();
  if (singleLine.length === 0) return "Nachricht";
  return singleLine.length > QUOTE_PREVIEW_LENGTH
    ? `${singleLine.slice(0, QUOTE_PREVIEW_LENGTH - 1)}…`
    : singleLine;
}

/** The reply draft of a strict chat: the reference and the quote text of the target. */
export function strictReplyPreview(
  item: TimelineItem,
  profiles: readonly ProfileRow[],
  selfUserid: string,
): { author: string; text: string; target: string } {
  const author =
    item.author.toLowerCase() === selfUserid.toLowerCase()
      ? "Du"
      : profileName(item.author, profiles);
  const singleLine = messageSummary(item).replace(/\s+/g, " ").trim();
  const text =
    item.deleted === true
      ? "Nachricht gelöscht"
      : singleLine.length === 0
        ? "Nachricht"
        : singleLine;
  return { author, text, target: strictTarget(item) };
}
