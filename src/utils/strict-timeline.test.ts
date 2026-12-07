/** @jest-environment node */

import type { ProjectChatResult, TimelineItem } from "../envelope";
import type { ProfileRow } from "../storage/types";
import {
  buildStrictEntries,
  filterTimelineByTag,
  profileName,
  projectionTagList,
  reactionSummaries,
  replyQuoteText,
  strictEntryKey,
  strictReplyPreview,
  strictTarget,
  tagDisplays,
} from "./strict-timeline";

const item = (serverId: number, overrides: Partial<TimelineItem> = {}): TimelineItem => ({
  serverId,
  kind: "message",
  author: "abcdit01",
  eventId: `event-${serverId}`,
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

  test("places the unread divider before the first unread message in display order", () => {
    const entries = buildStrictEntries(
      [item(1), item(2), item(3)],
      { 1: day(6), 2: day(6), 3: day(6) },
      2,
    );
    expect([...entries].reverse().map((entry) =>
      entry.kind === "item"
        ? `message-${entry.item.serverId}`
        : entry.kind === "unread"
          ? `unread-${entry.serverId}`
          : entry.kind,
    )).toEqual(["day", "message-1", "unread-2", "message-2", "message-3"]);
  });

  test("omits the unread divider if its message is not in the displayed timeline", () => {
    const entries = buildStrictEntries([item(1)], { 1: day(6) }, 2);
    expect(entries.some((entry) => entry.kind === "unread")).toBe(false);
  });
});

describe("strictEntryKey", () => {
  test("a pending virtual item and the real item with the same author and event id share a key", () => {
    const pending = buildStrictEntries(
      [item(9001, { author: "ABCDIT01", eventId: "3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071" })],
      { 9001: day(6) },
    )[0];
    const confirmed = buildStrictEntries(
      [item(12, { author: "abcdit01", eventId: "3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071" })],
      { 12: day(6) },
    )[0];
    expect(strictEntryKey(pending)).toBe("e-abcdit01-3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071");
    expect(strictEntryKey(confirmed)).toBe(strictEntryKey(pending));
  });

  test("a plain row without an event id yields s-<serverId>", () => {
    const noId = buildStrictEntries([item(7, { eventId: null })], { 7: day(6) })[0];
    expect(strictEntryKey(noId)).toBe("s-7");
  });

  test("day separators and outsider groups get their own prefixes", () => {
    const entries = buildStrictEntries(
      [item(1, { participation: "outsider", outsiderGroup: { id: 4, count: 1 } })],
      { 1: day(6) },
    );
    expect(entries.map(strictEntryKey)).toEqual([
      "o-4",
      `day-${new Date(day(6)).toLocaleDateString()}`,
    ]);
  });
});

describe("strictTarget", () => {
  test("prefers the event id and falls back to the plain reference", () => {
    expect(strictTarget(item(4))).toBe("event-4");
    expect(strictTarget(item(4, { eventId: null }))).toBe("");
  });
});

describe("replyQuoteText", () => {
  test("finds the target by event id", () => {
    const timeline = [item(1, { text: "Hallo" })];
    expect(replyQuoteText(timeline, "event-1")).toBe("Hallo");
  });

  test("reports a missing and a deleted target", () => {
    const timeline = [item(1, { deleted: true, text: "Nachricht gelöscht" })];
    expect(replyQuoteText(timeline, "event-9")).toBe("Nachricht nicht verfügbar");
    expect(replyQuoteText(timeline, "event-1")).toBe("Nachricht gelöscht");
  });

  test("collapses whitespace and clips to about 80 characters", () => {
    const long = `${"a".repeat(60)}\n\n${"b".repeat(60)}`;
    const quote = replyQuoteText([item(1, { text: long })], "event-1");
    expect(quote).not.toContain("\n");
    expect(quote.length).toBe(80);
    expect(quote.endsWith("…")).toBe(true);
  });

  test("keeps a short text unchanged and names an empty one", () => {
    expect(replyQuoteText([item(1, { text: "kurz" })], "event-1")).toBe("kurz");
    expect(replyQuoteText([item(1, { text: "   " })], "event-1")).toBe("Nachricht");
  });
});

describe("strictReplyPreview", () => {
  const profiles = [
    { userid: "bea", nickname: "Bea", fullname: "Bea Beispiel" },
  ] as unknown as ProfileRow[];

  test("uses the profile name of the author and the target reference", () => {
    expect(strictReplyPreview(item(3, { author: "bea" }), profiles, "abcdit01")).toEqual({
      author: "Bea",
      text: "Text 3",
      target: "event-3",
    });
  });

  test("names the own author Du and marks a deleted target", () => {
    expect(strictReplyPreview(item(3, { deleted: true }), profiles, "abcdit01")).toEqual({
      author: "Du",
      text: "Nachricht gelöscht",
      target: "event-3",
    });
  });
});

describe("profileName", () => {
  const profiles = [
    { userid: "bea", nickname: "Bea", fullname: "Bea Beispiel" },
    { userid: "carl", nickname: "  ", fullname: "Carl Carlsen" },
  ] as unknown as ProfileRow[];

  test("prefers the nickname, then the fullname, then the userid", () => {
    expect(profileName("BEA", profiles)).toBe("Bea");
    expect(profileName("carl", profiles)).toBe("Carl Carlsen");
    expect(profileName("dora", profiles)).toBe("dora");
  });
});

describe("reactionSummaries", () => {
  const projection = {
    reactions: { "event-1": { "👍": ["abcdit01", "bea"], "🎉": ["bea"] } },
  } as unknown as ProjectChatResult;

  test("counts the authors, marks the own reaction and sorts by emoji", () => {
    expect(reactionSummaries(projection, "event-1", "ABCDIT01")).toEqual([
      { emoji: "🎉", count: 1, mine: false },
      { emoji: "👍", count: 2, mine: true },
    ]);
  });

  test("returns an empty list for an unknown target", () => {
    expect(reactionSummaries(projection, "event-9", "abcdit01")).toEqual([]);
  });
});

describe("tagDisplays and projectionTagList", () => {
  const projection = {
    tags: {
      "event-1": [{ key: "pruefung", display: "Prüfung" }],
      "event-2": [
        { key: "pruefung", display: "PRÜFUNG" },
        { key: "wichtig", display: "Wichtig" },
      ],
    },
  } as unknown as ProjectChatResult;

  test("lists the displays of one target", () => {
    expect(tagDisplays(projection, "event-2")).toEqual(["PRÜFUNG", "Wichtig"]);
    expect(tagDisplays(projection, "event-9")).toEqual([]);
  });

  test("lists every distinct tag once, sorted for German", () => {
    expect(projectionTagList(projection)).toEqual(["Prüfung", "Wichtig"]);
  });
});

describe("filterTimelineByTag", () => {
  const projection = {
    timeline: [item(1), item(2), item(3)],
    tags: {
      "event-1": [{ key: "prüfung", display: "Prüfung" }],
      "event-2": [{ key: "wichtig", display: "Wichtig" }],
    },
  } as unknown as ProjectChatResult;

  test("returns the whole timeline for a null tag", () => {
    expect(filterTimelineByTag(projection, null)).toBe(projection.timeline);
  });

  test("keeps only the items that carry the tag", () => {
    expect(filterTimelineByTag(projection, "Prüfung").map((entry) => entry.serverId)).toEqual([1]);
    expect(filterTimelineByTag(projection, "Wichtig").map((entry) => entry.serverId)).toEqual([2]);
  });

  test("compares by tag key, so the spelling of the chip does not matter", () => {
    expect(filterTimelineByTag(projection, "PRÜFUNG").map((entry) => entry.serverId)).toEqual([1]);
  });

  test("returns an empty list for a tag nobody carries", () => {
    expect(filterTimelineByTag(projection, "Unbekannt")).toEqual([]);
  });
});
