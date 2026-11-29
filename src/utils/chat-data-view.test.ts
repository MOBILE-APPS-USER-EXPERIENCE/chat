/** @jest-environment node */
import type { MessageReactionRow, MessageTagRow } from "../storage/types";
import {
  chatTagList,
  messageIdOf,
  messageIdsWithTag,
  reactionsByMessageId,
  tagsByMessageId,
} from "./chat-data-view";

const tag = (
  target: string,
  tagKey: string,
  display = tagKey,
  chatId = 1,
): MessageTagRow => ({
  chatId,
  target,
  tagKey,
  display,
  origin: "local",
  updatedAt: 100,
});

const reaction = (
  target: string,
  userid: string,
  emoji: string,
  chatId = 1,
): MessageReactionRow => ({
  chatId,
  target,
  userid,
  emoji,
  origin: "local",
  updatedAt: 100,
});

describe("messageIdOf", () => {
  it("reads the server id of a legacy reference", () => {
    expect(messageIdOf("m1")).toBe(1);
    expect(messageIdOf("m4711")).toBe(4711);
  });

  it("rejects event ids, malformed references and non-positive ids", () => {
    expect(messageIdOf("3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071")).toBeNull();
    expect(messageIdOf("m")).toBeNull();
    expect(messageIdOf("m0")).toBeNull();
    expect(messageIdOf("m-1")).toBeNull();
    expect(messageIdOf("m1a")).toBeNull();
    expect(messageIdOf("M1")).toBeNull();
    expect(messageIdOf("")).toBeNull();
  });

  it("rejects ids that are not safe integers", () => {
    expect(messageIdOf("m9007199254740993")).toBeNull();
  });
});

describe("tagsByMessageId", () => {
  it("groups display names by message id and keeps row order", () => {
    const rows = [
      tag("m5", "pruefung", "Prüfung"),
      tag("m5", "wichtig", "Wichtig"),
      tag("m2", "pruefung", "Prüfung"),
    ];
    expect([...tagsByMessageId(rows)]).toEqual([
      [5, ["Prüfung", "Wichtig"]],
      [2, ["Prüfung"]],
    ]);
  });

  it("ignores rows whose target is an event id", () => {
    const rows = [
      tag("3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071", "event", "Event"),
      tag("m7", "lokal", "Lokal"),
    ];
    expect([...tagsByMessageId(rows)]).toEqual([[7, ["Lokal"]]]);
  });

  it("returns an empty map for no rows", () => {
    expect(tagsByMessageId([]).size).toBe(0);
  });
});

describe("chatTagList", () => {
  it("lists each tag key once with the display of its first row", () => {
    const rows = [
      tag("m1", "projekt-a", "Projekt A"),
      tag("m2", "projekt-a", "projekt a"),
      tag("m3", "pruefung", "Prüfung"),
    ];
    expect(chatTagList(rows)).toEqual(["Projekt A", "Prüfung"]);
  });

  it("sorts with the German locale", () => {
    const rows = [
      tag("m1", "z", "Zebra"),
      tag("m2", "a", "Äpfel"),
      tag("m3", "o", "Orange"),
    ];
    expect(chatTagList(rows)).toEqual(["Äpfel", "Orange", "Zebra"]);
  });

  it("returns an empty list for no rows", () => {
    expect(chatTagList([])).toEqual([]);
  });
});

describe("messageIdsWithTag", () => {
  it("returns the ids of the matching tag key, newest first", () => {
    const rows = [
      tag("m3", "prüfung", "Prüfung"),
      tag("m10", "prüfung", "Prüfung"),
      tag("m7", "wichtig", "Wichtig"),
    ];
    expect(messageIdsWithTag(rows, "prüfung")).toEqual([10, 3]);
  });

  it("matches the tag key, not the display spelling", () => {
    const rows = [tag("m4", "projekt a", "Projekt A")];
    expect(messageIdsWithTag(rows, "  PROJEKT   A ")).toEqual([4]);
    expect(messageIdsWithTag(rows, "Projekt B")).toEqual([]);
  });

  it("ignores event-id targets and duplicates", () => {
    const rows = [
      tag("3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071", "prüfung", "Prüfung"),
      tag("m5", "prüfung", "Prüfung"),
      tag("m5", "prüfung", "Prüfung"),
    ];
    expect(messageIdsWithTag(rows, "Prüfung")).toEqual([5]);
  });
});

describe("reactionsByMessageId", () => {
  it("counts one entry per distinct emoji and marks the own reaction", () => {
    const rows = [
      reaction("m5", "alice", "👍"),
      reaction("m5", "bob", "👍"),
      reaction("m5", "alice", "🎉"),
    ];
    expect([...reactionsByMessageId(rows, "alice")]).toEqual([
      [
        5,
        [
          { emoji: "🎉", count: 1, mine: true },
          { emoji: "👍", count: 2, mine: true },
        ],
      ],
    ]);
  });

  it("compares userids case-insensitively", () => {
    const rows = [reaction("m1", "alice", "❤️")];
    expect(reactionsByMessageId(rows, "ALICE").get(1)).toEqual([
      { emoji: "❤️", count: 1, mine: true },
    ]);
    expect(reactionsByMessageId(rows, "bob").get(1)).toEqual([
      { emoji: "❤️", count: 1, mine: false },
    ]);
  });

  it("sorts emoji by plain code units, not by locale", () => {
    const rows = [
      reaction("m2", "alice", "😮"),
      reaction("m2", "alice", "👍"),
      reaction("m2", "alice", "❤️"),
    ];
    expect(reactionsByMessageId(rows, "alice").get(2)?.map((entry) => entry.emoji))
      .toEqual(["❤️", "👍", "😮"]);
  });

  it("keeps several messages apart and ignores event-id targets", () => {
    const rows = [
      reaction("m1", "alice", "👍"),
      reaction("m2", "bob", "😂"),
      reaction("3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071", "alice", "👍"),
    ];
    const byMessage = reactionsByMessageId(rows, "alice");
    expect([...byMessage.keys()]).toEqual([1, 2]);
    expect(byMessage.get(1)).toEqual([{ emoji: "👍", count: 1, mine: true }]);
    expect(byMessage.get(2)).toEqual([{ emoji: "😂", count: 1, mine: false }]);
  });

  it("returns an empty map for no rows", () => {
    expect(reactionsByMessageId([], "alice").size).toBe(0);
  });
});
