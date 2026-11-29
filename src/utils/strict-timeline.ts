import type { OutsiderGroup, TimelineItem } from "../envelope";

export type StrictEntry =
  | { kind: "item"; item: TimelineItem; time: number }
  | { kind: "outsider"; group: OutsiderGroup; items: TimelineItem[]; time: number }
  | { kind: "day"; text: string; time: number };

/**
 * Turns the ascending projection timeline into the newest-first list the inverted FlatList needs.
 * Consecutive outsider messages of one group collapse into a single entry, and day separators are
 * inserted between entries of different days (same rule as the foreign message list).
 */
export function buildStrictEntries(
  timeline: readonly TimelineItem[],
  times: Readonly<Record<number, number>>,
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
  return withSeparators;
}
