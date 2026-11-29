import { tagKey } from "../envelope";
import type { MessageReactionRow, MessageTagRow } from "../storage/types";

/**
 * Read-only views over the typed tag and reaction rows (ADR-006). The rows key their message by
 * a text reference (event id or `m<serverId>`); every chat is foreign today, so the UI only ever
 * sees `m<n>` targets. Event-id targets are ignored here instead of being guessed.
 */

const LEGACY_TARGET = /^m(\d+)$/;

/** The server id of an `m<digits>` reference, or null for anything else (event ids included). */
export function messageIdOf(target: string): number | null {
  const match = LEGACY_TARGET.exec(target);
  if (match === null) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Display names per message id, in row order. Rows with a non-`m<n>` target are ignored. */
export function tagsByMessageId(
  rows: readonly MessageTagRow[],
): Map<number, string[]> {
  const byMessage = new Map<number, string[]>();
  for (const row of rows) {
    const id = messageIdOf(row.target);
    if (id === null) continue;
    const displays = byMessage.get(id) ?? [];
    byMessage.set(id, displays);
    displays.push(row.display);
  }
  return byMessage;
}

/** The distinct tags of a chat, shown with the spelling of their first row, sorted for German. */
export function chatTagList(rows: readonly MessageTagRow[]): string[] {
  const byKey = new Map<string, string>();
  for (const row of rows) {
    if (!byKey.has(row.tagKey)) byKey.set(row.tagKey, row.display);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, "de"));
}

/** Message ids carrying the tag, newest first. */
export function messageIdsWithTag(
  rows: readonly MessageTagRow[],
  tag: string,
): number[] {
  const key = tagKey(tag);
  const ids = new Set<number>();
  for (const row of rows) {
    if (row.tagKey !== key) continue;
    const id = messageIdOf(row.target);
    if (id !== null) ids.add(id);
  }
  return [...ids].sort((a, b) => b - a);
}

/** One chip per distinct emoji of a message. */
export type ReactionSummary = {
  emoji: string;
  count: number;
  mine: boolean;
};

/** Plain code-unit comparison, so the order does not depend on the device locale. */
function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Reaction chips per message id, one entry per distinct emoji, sorted by emoji. `mine` is true
 * when the signed-in user reacted with that emoji (userids compare case-insensitively).
 */
export function reactionsByMessageId(
  rows: readonly MessageReactionRow[],
  selfUserid: string,
): Map<number, ReactionSummary[]> {
  const self = selfUserid.toLowerCase();
  const byMessage = new Map<number, Map<string, ReactionSummary>>();
  for (const row of rows) {
    const id = messageIdOf(row.target);
    if (id === null) continue;
    const byEmoji = byMessage.get(id) ?? new Map<string, ReactionSummary>();
    byMessage.set(id, byEmoji);
    const entry = byEmoji.get(row.emoji) ?? {
      emoji: row.emoji,
      count: 0,
      mine: false,
    };
    byEmoji.set(row.emoji, entry);
    entry.count += 1;
    if (row.userid.toLowerCase() === self) entry.mine = true;
  }

  const result = new Map<number, ReactionSummary[]>();
  for (const [id, byEmoji] of byMessage) {
    result.set(
      id,
      [...byEmoji.values()].sort((a, b) => compareCodeUnits(a.emoji, b.emoji)),
    );
  }
  return result;
}
