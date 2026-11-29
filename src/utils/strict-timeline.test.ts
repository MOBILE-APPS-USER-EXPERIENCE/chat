/** @jest-environment node */

import type { TimelineItem } from "../envelope";
import { buildStrictEntries } from "./strict-timeline";

const item = (serverId: number, overrides: Partial<TimelineItem> = {}): TimelineItem => ({
  serverId,
  kind: "message",
  author: "abcdit01",
  eventId: `event-${serverId}`,
  source: "event",
  participation: "verified",
  text: `Text ${serverId}`,
  edited: false,
  deleted: false,
  replyTo: null,
  ...overrides,
});

const day = (dayOfMonth: number): number => new Date(2026, 0, dayOfMonth, 12, 0).getTime();

describe("buildStrictEntries", () => {
  test("reverses the timeline into newest-first order and adds day separators", () => {
    const times = { 1: day(5), 2: day(6), 3: day(6) };
    const entries = buildStrictEntries([item(1), item(2), item(3)], times);
    expect(entries.map((entry) => entry.kind)).toEqual([
      "item", "item", "day", "item", "day",
    ]);
    expect(entries[0].kind === "item" && entries[0].item.serverId).toBe(3);
    expect(entries[3].kind === "item" && entries[3].item.serverId).toBe(1);
  });

  test("collapses consecutive outsider messages of one group into a single entry", () => {
    const group = { id: 7, count: 2 };
    const times = { 1: day(6), 2: day(6), 3: day(6) };
    const entries = buildStrictEntries([
      item(1, { participation: "outsider", outsiderGroup: group }),
      item(2, { participation: "outsider", outsiderGroup: group }),
      item(3),
    ], times);
    const outsider = entries.find((entry) => entry.kind === "outsider");
    expect(outsider?.kind === "outsider" && outsider.items.map((row) => row.serverId)).toEqual([2, 1]);
    expect(entries.filter((entry) => entry.kind === "outsider")).toHaveLength(1);
  });

  test("keeps separate outsider groups apart and falls back to time 0", () => {
    const entries = buildStrictEntries([
      item(1, { participation: "outsider", outsiderGroup: { id: 1, count: 1 } }),
      item(2, { participation: "outsider", outsiderGroup: { id: 2, count: 1 } }),
    ], {});
    expect(entries.filter((entry) => entry.kind === "outsider")).toHaveLength(2);
    expect(entries[0].time).toBe(0);
  });
});
