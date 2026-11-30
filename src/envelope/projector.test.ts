/** @jest-environment node */

import { buildChatName } from "./header";
import { encodeEvent } from "./codec";
import { projectChat } from "./projector";
import type { EnvelopeEvent, ProjectChatInput, ProjectionRow } from "./types";

const owner = "owner";
const member = "member";
const outsider = "outsider";

function wire(id: number, type: string, payload: Record<string, unknown> = {}): string {
  const event: EnvelopeEvent = {
    id: `event-${String(id).padStart(8, "0")}`,
    type,
    payload,
  };
  return encodeEvent(event);
}

function row(serverId: number, author: string, text: string | null): ProjectionRow {
  return { serverId, author, text };
}

function input(rows: ProjectionRow[], overrides: Partial<ProjectChatInput> = {}): ProjectChatInput {
  return {
    chat: {
      id: 17,
      name: "Study group",
      ownerUserid: owner,
      directchat: false,
      visibility: "private",
    },
    rows,
    participants: [owner, member],
    selfUserid: owner,
    ...overrides,
  };
}

function strict(rows: ProjectionRow[], overrides: Partial<ProjectChatInput> = {}): ProjectChatInput {
  return input(rows, {
    chat: { ...input(rows).chat, name: buildChatName("Study group", { kind: "group", moderation: false }) },
    ...overrides,
  });
}

function timeline(result: ReturnType<typeof projectChat>) {
  return result.timeline;
}

describe("projectChat chat mode", () => {
  test("foreign chat has legacy rows only and never interprets events", () => {
    const result = projectChat(input([row(1, member, wire(1, "message", { text: "encoded" }))]));
    expect(result.mode).toBe("foreign");
    expect(timeline(result)[0]).toMatchObject({ source: "legacy", text: wire(1, "message", { text: "encoded" }) });
    expect(result.counters).toEqual({ undecodable: 0, newerVersion: 0, unknownType: 0, rejected: 0, duplicates: 0 });
  });

  test("chat 0 is never strict even when it has a valid name header", () => {
    const chat = { ...input([]).chat, id: 0, name: buildChatName("Study group", { kind: "group", moderation: false }) };
    expect(projectChat(input([row(2, owner, wire(2, "message", { text: "plain" }))], { chat })).mode).toBe("foreign");
  });

  test("header starts strict mode at the first row and wins over upgrades", () => {
    const rows = [
      row(4, owner, wire(4, "chat.upgrade", { kind: "system" })),
      row(8, member, wire(8, "message", { text: "strict" })),
    ];
    const result = projectChat(strict(rows));
    expect(result.startServerId).toBe(4);
    expect(result.header?.kind).toBe("group");
    expect(timeline(result).map((item) => item.source)).toEqual(["event"]);
  });

  test("owner upgrade starts strict at its row while earlier and later-unrelated rows remain legacy", () => {
    const rows = [
      row(1, member, "before"),
      row(3, owner, wire(3, "chat.upgrade", { kind: "group" })),
      row(4, member, wire(4, "message", { text: "after" })),
    ];
    const result = projectChat(input(rows));
    expect(result.mode).toBe("strict");
    expect(result.startServerId).toBe(3);
    expect(timeline(result).map((item) => [item.serverId, item.source])).toEqual([[1, "legacy"], [4, "event"]]);
  });

  test("later upgrades, non-owner upgrades, and direct-kind mismatches are ignored", () => {
    const badUpgradeRows = [
      row(1, outsider, wire(1, "chat.upgrade", { kind: "group" })),
      row(2, owner, wire(2, "chat.upgrade", { kind: "direct" })),
    ];
    expect(projectChat(input(badUpgradeRows)).mode).toBe("foreign");
    const later = projectChat(input([
      row(1, owner, wire(1, "chat.upgrade", { kind: "group" })),
      row(2, owner, wire(2, "chat.upgrade", { kind: "system" })),
      row(3, member, wire(3, "message", { text: "visible" })),
    ]));
    expect(later.header?.kind).toBe("group");
    expect(timeline(later).map((item) => item.kind)).toEqual(["message"]);
    const mismatchedHeader = buildChatName("Direct", { kind: "direct", moderation: false });
    const mismatch = projectChat(input([row(1, member, "plain")], {
      chat: { ...input([]).chat, name: mismatchedHeader, directchat: false },
    }));
    expect(mismatch.mode).toBe("foreign");
  });
});

describe("projectChat event identity and references", () => {
  test("same-author duplicate id keeps the first row; another author is kept and references resolve to the lowest id", () => {
    const repeated = "shared-event-id";
    const rows = [
      row(1, member, encodeEvent({ id: repeated, type: "message", payload: { text: "first" } })),
      row(2, member, encodeEvent({ id: repeated, type: "message", payload: { text: "duplicate" } })),
      row(3, outsider, encodeEvent({ id: repeated, type: "message", payload: { text: "other author" } })),
      row(4, owner, wire(4, "reaction", { target: repeated, emoji: "⭐", active: true })),
      row(5, member, wire(5, "edit", { target: repeated, text: "edited lowest id" })),
    ];
    const result = projectChat(strict(rows));
    expect(result.counters.duplicates).toBe(1);
    expect(timeline(result).map((item) => item.text)).toEqual(["edited lowest id", "other author"]);
    expect(result.reactions[repeated]).toEqual({ "⭐": [owner] });
  });

  test("a reference to a later message is rejected", () => {
    const result = projectChat(strict([
      row(1, owner, wire(1, "edit", { target: "event-00000002", text: "edit" })),
      row(2, member, wire(2, "message", { text: "later" })),
    ]));
    expect(result.counters.rejected).toBe(1);
    expect(timeline(result).map((item) => item.text)).toEqual(["later"]);
  });

  test("reaction and tag can target a legacy m<n> row", () => {
    const result = projectChat(strict([
      row(3, member, "legacy-like row"),
      row(4, owner, wire(4, "reaction", { target: "m3", emoji: "👍", active: true })),
      row(5, owner, wire(5, "tag", { target: "m3", tag: "Projekt", active: true })),
    ]));
    expect(result.reactions.m3).toEqual({ "👍": [owner] });
    expect(result.tags.m3).toEqual([{ key: "projekt", display: "Projekt" }]);
  });

  test("reply references must point to an earlier message", () => {
    const result = projectChat(strict([
      row(1, member, wire(1, "message", {
        text: "reply",
        replyTo: { eventId: "future-message", quote: "later" },
      })),
      row(2, member, encodeEvent({ id: "future-message", type: "message", payload: { text: "target" } })),
    ]));
    expect(result.counters.rejected).toBe(1);
    expect(timeline(result).map((item) => item.text)).toEqual(["target"]);
  });
});

describe("projectChat message changes", () => {
  test("author edits apply in ascending order, highest edit wins, other-author edits are rejected", () => {
    const target = "message-target";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "original" } })),
      row(2, outsider, wire(2, "edit", { target, text: "unauthorized" })),
      row(3, member, wire(3, "edit", { target, text: "first edit" })),
      row(8, member, wire(8, "edit", { target, text: "last edit" })),
    ]));
    expect(timeline(result)[0]).toMatchObject({ text: "last edit", edited: true });
    expect(result.counters.rejected).toBe(1);
  });

  test("author delete and moderated owner delete are final; edits after deletion are ignored", () => {
    const target = "delete-target";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "secret" } })),
      row(2, member, wire(2, "delete", { target })),
      row(3, member, wire(3, "edit", { target, text: "resurrected" })),
      row(4, owner, wire(4, "delete", { target: "missing-reference" })),
    ]));
    expect(timeline(result)[0]).toMatchObject({ text: "Nachricht gelöscht", deleted: true });
    expect(result.counters.rejected).toBe(1);
  });

  test.each([false, true])("owner moderation flag %s controls deletes by owner", (moderation) => {
    const target = "owned-message";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "keep or delete" } })),
      row(2, owner, wire(2, "delete", { target })),
    ], {
      chat: {
        ...strict([]).chat,
        name: buildChatName("Study group", { kind: "group", moderation }),
      },
    }));
    expect(timeline(result)[0].deleted).toBe(moderation);
    expect(result.counters.rejected).toBe(moderation ? 0 : 1);
  });
});

describe("projectChat questions and votes (ADR-009)", () => {
  const target = "question-target";
  const question = (author: string) =>
    row(1, author, encodeEvent({ id: target, type: "message", payload: { text: "Wie geht Aufgabe 3?" } }));

  test("only the author marks a question, and the last state wins", () => {
    const result = projectChat(strict([
      question(member),
      row(2, owner, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "question", { target, active: true })),
    ]));
    expect(result.questions).toEqual([target]);
    expect(result.counters.rejected).toBe(1);

    const unmarked = projectChat(strict([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "question", { target, active: false })),
    ]));
    expect(unmarked.questions).toEqual([]);
  });

  test("votes are last-event-wins per person, without own votes and outsiders", () => {
    const result = projectChat(strict([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, owner, wire(3, "vote", { target, active: true })),
      row(4, owner, wire(4, "vote", { target, active: true })),
      row(5, member, wire(5, "vote", { target, active: true })),
      row(6, outsider, wire(6, "vote", { target, active: true })),
    ]));
    expect(result.votes[target]).toEqual([owner]);
    expect(result.counters.rejected).toBe(2);

    const withdrawn = projectChat(strict([
      question(member),
      row(2, owner, wire(2, "vote", { target, active: true })),
      row(3, owner, wire(3, "vote", { target, active: false })),
    ]));
    expect(withdrawn.votes[target]).toBeUndefined();
  });

  test("a deleted message is no question, also when deleted after marking", () => {
    const result = projectChat(strict([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "delete", { target })),
      row(4, member, wire(4, "question", { target, active: true })),
    ]));
    expect(result.questions).toEqual([]);
  });

  test("lists questions oldest first and can target a legacy m<n> row", () => {
    const result = projectChat(strict([
      row(1, member, null),
      row(2, owner, encodeEvent({ id: "second-question", type: "message", payload: { text: "Zweite" } })),
      row(3, owner, wire(3, "question", { target: "second-question", active: true })),
      row(4, member, wire(4, "question", { target: "m1", active: true })),
    ]));
    expect(result.questions).toEqual(["m1", "second-question"]);
  });

  test("foreign chats have no questions and votes", () => {
    const result = projectChat(input([question(member)]));
    expect(result.questions).toEqual([]);
    expect(result.votes).toEqual({});
  });
});

describe("projectChat reactions and tags", () => {
  test("reaction on/off is last-event-wins, supports several emoji, and rejects outsiders", () => {
    const target = "react-target";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "hello" } })),
      row(2, member, wire(2, "reaction", { target, emoji: "👍", active: true })),
      row(3, member, wire(3, "reaction", { target, emoji: "⭐", active: true })),
      row(4, member, wire(4, "reaction", { target, emoji: "👍", active: false })),
      row(5, outsider, wire(5, "reaction", { target, emoji: "❤️", active: true })),
    ]));
    expect(result.reactions[target]).toEqual({ "⭐": [member] });
    expect(result.counters.rejected).toBe(1);
  });

  test("tag identity is case-insensitive, latest spelling wins, and removes deactivate it", () => {
    const target = "tag-target";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "hello" } })),
      row(2, member, wire(2, "tag", { target, tag: " Café   Club ", active: true })),
      row(3, member, wire(3, "tag", { target, tag: "CAFÉ Club", active: true })),
      row(4, member, wire(4, "tag", { target, tag: "café club", active: false })),
    ]));
    expect(result.tags[target]).toEqual([]);
  });

  test("active tag identity retains the latest display spelling", () => {
    const target = "tag-spelling-target";
    const result = projectChat(strict([
      row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "hello" } })),
      row(2, member, wire(2, "tag", { target, tag: "Projekt A", active: true })),
      row(3, member, wire(3, "tag", { target, tag: "PROJEKT   A", active: true })),
    ]));
    expect(result.tags[target]).toEqual([{ key: "projekt a", display: "PROJEKT A" }]);
  });

  test("tag add/remove supports active display spelling and enforces the 20-tag cap", () => {
    const target = "tag-cap-target";
    const rows = [row(1, member, encodeEvent({ id: target, type: "message", payload: { text: "hello" } }))];
    for (let index = 0; index < 21; index += 1) {
      rows.push(row(index + 2, member, wire(index + 2, "tag", { target, tag: `Tag ${index}`, active: true })));
    }
    rows.push(row(23, outsider, wire(23, "tag", { target, tag: "outsider", active: true })));
    const result = projectChat(strict(rows));
    expect(result.tags[target]).toHaveLength(20);
    expect(result.counters.rejected).toBe(2);
  });
});

describe("projectChat membership, visibility, and metadata", () => {
  test("joined/left intervals handle rejoin, duplicate joins, orphan leaves, and ex-member verification", () => {
    const rows = [
      row(1, outsider, wire(1, "left")),
      row(2, outsider, wire(2, "joined")),
      row(3, outsider, wire(3, "joined")),
      row(4, outsider, wire(4, "message", { text: "joined outsider" })),
      row(5, outsider, wire(5, "left")),
      row(6, outsider, wire(6, "message", { text: "ex-member" })),
      row(7, outsider, wire(7, "joined")),
      row(8, outsider, wire(8, "message", { text: "rejoined" })),
    ];
    const result = projectChat(strict(rows));
    expect(timeline(result).filter((item) => item.kind === "message").map((item) => item.participation))
      .toEqual(["unverified", "outsider", "unverified"]);
    expect(timeline(result).find((item) => item.serverId === 2)?.participation).toBe("unverified");
    expect(timeline(result).filter((item) => item.kind === "system").map((item) => item.serverId))
      .toEqual([2, 5, 7]);
  });

  test("outsider messages collapse together and strict plain rows are labelled", () => {
    const result = projectChat(strict([
      row(1, outsider, "plain outsider"),
      row(2, outsider, wire(2, "message", { text: "outsider event" })),
      row(3, member, "plain member"),
    ]));
    expect(timeline(result).slice(0, 2).map((item) => item.outsiderGroup)).toEqual([
      { id: 1, count: 2 },
      { id: 1, count: 2 },
    ]);
    expect(timeline(result)[2]).toMatchObject({
      source: "plain",
      participation: "verified",
      displayLabel: "Fremd-Client, nicht verifiziert",
    });
  });

  test("a plain row in a strict chat decodes the server's quote entities", () => {
    const result = projectChat(strict([row(1, member, "He said &#34;hi&#34;")]));
    expect(timeline(result)[0]).toMatchObject({
      source: "plain",
      text: 'He said "hi"',
    });
  });

  test("undecodable and newer-version rows are visible; unknown and rejected events are hidden", () => {
    const result = projectChat(strict([
      row(1, member, "cc1.!"),
      row(2, member, "cc2.e30"),
      row(3, member, wire(3, "future.feature", { stuff: true })),
      row(4, member, wire(4, "message", { text: "   " })),
      row(5, member, wire(5, "message", { text: "visible" })),
    ]));
    expect(timeline(result).map((item) => item.kind)).toEqual(["unreadable", "newer-version", "message"]);
    expect(result.counters).toEqual({
      undecodable: 1, newerVersion: 1, unknownType: 1, rejected: 1, duplicates: 0,
    });
  });

  test("only the owner can rename the chat", () => {
    const result = projectChat(strict([
      row(1, outsider, wire(1, "chat.rename", { name: "forged" })),
      row(2, owner, wire(2, "chat.rename", { name: "New name" })),
      row(3, owner, wire(3, "chat.rename", { name: "Latest name" })),
    ]));
    expect(result.displayName).toBe("Latest name");
    expect(result.counters.rejected).toBe(1);
  });

  test("personal chats accept preferences only from the owner when selfUserid matches", () => {
    const personal = {
      ...input([]).chat,
      name: buildChatName("Cloud-Sync", { kind: "personal", moderation: false }),
    };
    const rows = [
      row(1, owner, wire(1, "preference.set", { key: "mute", chatId: 7, value: true })),
      row(2, member, wire(2, "preference.set", { key: "mute", value: false })),
    ];
    const result = projectChat(input(rows, { chat: personal, participants: [owner, member] }));
    expect(result.preferences).toEqual({ mute: { "7": true } });
    expect(result.counters.rejected).toBe(1);
    const otherSelf = projectChat(input(rows.slice(0, 1), { chat: personal, selfUserid: member }));
    expect(otherSelf.preferences).toEqual({});
    expect(otherSelf.counters.rejected).toBe(1);
    const ignoredOutsidePersonal = projectChat(strict([
      row(1, owner, wire(1, "preference.set", { key: "mute", value: true })),
    ]));
    expect(ignoredOutsidePersonal.preferences).toEqual({});
    expect(ignoredOutsidePersonal.counters.rejected).toBe(0);
  });

  test("personal chats interpret only preference.set and reject every other known event", () => {
    const personal = {
      ...input([]).chat,
      name: buildChatName("Cloud-Sync", { kind: "personal", moderation: false }),
    };
    const rows = [
      row(1, owner, wire(1, "message", { text: "hello" })),
      row(2, owner, wire(2, "reaction", { target: "m1", emoji: "👍", active: true })),
      row(3, owner, wire(3, "tag", { target: "m1", tag: "Projekt A", active: true })),
      row(4, owner, wire(4, "joined")),
      row(5, owner, wire(5, "preference.set", { key: "mute", value: true })),
    ];
    const result = projectChat(input(rows, { chat: personal }));

    expect(result.timeline).toEqual([]);
    expect(result.reactions).toEqual({});
    expect(result.tags).toEqual({});
    expect(result.preferences).toEqual({ mute: { "": true } });
    expect(result.counters.rejected).toBe(4);
    expect(result.counters.unknownType).toBe(0);
  });

  test("personal chats still count unknown types as unknownType", () => {
    const personal = {
      ...input([]).chat,
      name: buildChatName("Cloud-Sync", { kind: "personal", moderation: false }),
    };
    const result = projectChat(input([row(1, owner, wire(1, "future.type", { a: 1 }))], { chat: personal }));

    expect(result.timeline).toEqual([]);
    expect(result.counters).toEqual({
      undecodable: 0, newerVersion: 0, unknownType: 1, rejected: 0, duplicates: 0,
    });
  });

  test("projection is deterministic and does not mutate its input", () => {
    const source = strict([
      row(2, outsider, "plain outsider"),
      row(1, member, wire(1, "message", { text: "hello" })),
    ]);
    const before = structuredClone(source);
    expect(projectChat(source)).toEqual(projectChat(source));
    expect(source).toEqual(before);
  });
});
