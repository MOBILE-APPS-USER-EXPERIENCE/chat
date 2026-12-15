/** @jest-environment node */

import { encodeEvent } from "./codec";
import { buildChatName } from "./header";
import { projectChat } from "./projector";
import type { ChatHeader, EnvelopeEvent, ProjectChatInput, ProjectionRow } from "./types";

const owner = "owner";
const member = "member";
const outsider = "outsider";

const noCounters = { undecodable: 0, newerVersion: 0, unknownType: 0, rejected: 0, duplicates: 0, plain: 0 };

function wire(id: number, type: string, payload: Record<string, unknown> = {}): string {
  const event: EnvelopeEvent = {
    id: `event-${String(id).padStart(8, "0")}`,
    type,
    payload,
  };
  return encodeEvent(event);
}

function message(id: string, text: string): string {
  return encodeEvent({ id, type: "message", payload: { text } });
}

function row(serverId: number, author: string, text: string | null, photoId?: string | null): ProjectionRow {
  return photoId === undefined
    ? { serverId, author, text }
    : { serverId, author, text, photoId };
}

function headerName(patch: Partial<ChatHeader> = {}): string {
  return buildChatName({ kind: "group", moderation: false, name: "Study group", ...patch });
}

function systemHeaderName(purpose: "admin" | "profiles"): string {
  return buildChatName({ kind: "system", moderation: false, purpose, name: purpose });
}

function input(rows: ProjectionRow[], overrides: Partial<ProjectChatInput> = {}): ProjectChatInput {
  return {
    chat: {
      id: 17,
      name: headerName(),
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

function withHeader(rows: ProjectionRow[], header: Partial<ChatHeader>): ProjectChatInput {
  return input(rows, { chat: { ...input(rows).chat, name: headerName(header) } });
}

describe("forum posts", () => {
  const post = row(1, member, wire(1, "forum.post", { chat: 42, title: "Titel", preview: "Text" }));
  const known = new Map([[42, { ownerUserid: member, kind: "forum-post" as const, gone: false }]]);
  const forum = (rows: ProjectionRow[], moderation = false): ProjectChatInput => ({
    ...withHeader(rows, { kind: "forum", moderation }),
    postChats: known,
  });

  test("accepts only a known post chat owned by the event author", () => {
    expect(projectChat(forum([post])).forumPosts).toMatchObject([{ chat: 42, author: member }]);
    const unknown = forum([post]);
    unknown.postChats = new Map();
    expect(projectChat(unknown).counters.rejected).toBe(1);
    unknown.postChats = known;
    expect(projectChat(unknown).forumPosts).toHaveLength(1);
    for (const chat of [
      { ownerUserid: owner, kind: "forum-post" as const, gone: false },
      { ownerUserid: member, kind: "group" as const, gone: false },
    ]) {
      expect(projectChat({ ...forum([post]), postChats: new Map([[42, chat]]) }).counters.rejected).toBe(1);
    }
    expect(projectChat({ ...input([post]), postChats: known }).counters.rejected).toBe(1);
  });

  test("hides posts deleted by their author or by a moderating forum owner", () => {
    const deletion = (author: string) => row(2, author, wire(2, "delete", { target: "event-00000001" }));
    expect(projectChat(forum([post, deletion(member)])).forumPosts).toHaveLength(0);
    expect(projectChat(forum([post, deletion(owner)], true)).forumPosts).toHaveLength(0);
    const rejected = projectChat(forum([post, deletion(owner)]));
    expect(rejected.forumPosts).toHaveLength(1);
    expect(rejected.counters.rejected).toBe(1);
  });

  test("hides a post when its chat is gone", () => {
    const gone = new Map([[42, { ownerUserid: member, kind: "forum-post" as const, gone: true }]]);
    expect(projectChat({ ...forum([post]), postChats: gone }).forumPosts).toHaveLength(0);
  });
});

describe("projectChat header", () => {
  test("catalog events are hidden outside the Main Chat", () => {
    const result = projectChat(input([row(1, owner, wire(1, "gallery.add", { name: "Picture" }))]));
    expect(result.timeline).toEqual([]);
    expect(result.counters.rejected).toBe(1);
  });

  test("group image updates stay out of the timeline and reject a non-owner", () => {
    const result = projectChat(input([row(1, owner, wire(1, "chat.image")), row(2, member, wire(2, "chat.image"))]));
    expect(result.timeline).toEqual([]);
    expect(result.counters.rejected).toBe(1);
  });

  test("attachment-only messages use the ids of their server row", () => {
    const text = wire(1, "message", { text: "", attachments: { photo: "Foto.png", file: "../Datei.pdf", id: "fake" } });
    const result = projectChat(input([{ ...row(1, owner, text), photoId: "png-42", fileId: "file-42" }]));
    expect(result.timeline).toHaveLength(1);
    expect(result.timeline[0]).toMatchObject({
      text: "", attachments: [
        { kind: "photo", name: "Foto.png", serverId: "png-42" },
        { kind: "file", name: "_Datei.pdf", serverId: "file-42" },
      ],
    });
    const pending = projectChat(input([row(1, owner, text)]));
    expect(pending.timeline[0]?.attachments?.every((attachment) => attachment.serverId === undefined)).toBe(true);
  });

  test("a chat without a valid header projects to nothing", () => {
    const rows = [row(1, member, wire(1, "message", { text: "hidden" }))];
    const result = projectChat(input(rows, { chat: { ...input(rows).chat, name: "Study group" } }));
    expect(result.header).toBeNull();
    expect(result.timeline).toEqual([]);
    expect(result.counters).toEqual(noCounters);
  });

  test("chat 0 is never ours, even with a valid header", () => {
    const rows = [row(1, owner, wire(1, "message", { text: "x" }))];
    const result = projectChat(input(rows, { chat: { ...input(rows).chat, id: 0 } }));
    expect(result.header).toBeNull();
  });

  test("a header kind that mismatches the directchat flag is not ours", () => {
    const direct = headerName({ kind: "direct" });
    const rows: ProjectionRow[] = [];
    expect(projectChat(input(rows, { chat: { ...input(rows).chat, name: direct, directchat: false } })).header)
      .toBeNull();
    expect(projectChat(input(rows, { chat: { ...input(rows).chat, name: direct, directchat: true } })).header)
      .toMatchObject({ kind: "direct" });
  });

  test("the display name comes from the header, a later owner rename overrides it", () => {
    expect(projectChat(input([])).displayName).toBe("Study group");
  });

  test("a chat.upgrade event is an unknown type", () => {
    const result = projectChat(input([row(1, owner, wire(1, "chat.upgrade", { kind: "group" }))]));
    expect(result.counters.unknownType).toBe(1);
    expect(result.timeline).toEqual([]);
  });
});

describe("projectChat event identity and references", () => {
  test("same-author duplicate id keeps the first row; another author is kept and references resolve to the lowest id", () => {
    const repeated = "shared-event-id";
    const rows = [
      row(1, member, message(repeated, "first")),
      row(2, member, message(repeated, "duplicate")),
      row(3, outsider, message(repeated, "other author")),
      row(4, owner, wire(4, "reaction", { target: repeated, emoji: "⭐", active: true })),
      row(5, member, wire(5, "edit", { target: repeated, text: "edited lowest id" })),
    ];
    const result = projectChat(input(rows));
    expect(result.counters.duplicates).toBe(1);
    expect(result.timeline.map((item) => item.text)).toEqual(["edited lowest id", "other author"]);
    expect(result.reactions[repeated]).toEqual({ "⭐": [owner] });
  });

  test("read events advance the reader's cursor; messages and reactions also imply a read", () => {
    const rows = [
      row(1, owner, message("owner-message", "sent")),
      row(2, member, message("member-message", "received")),
      row(3, owner, wire(3, "read", { target: "member-message" })),
      row(4, member, wire(4, "reaction", { target: "owner-message", emoji: "👍", active: true })),
      row(5, outsider, message("outsider-message", "not a member")),
      row(6, outsider, wire(6, "read", { target: "member-message" })),
    ];

    const result = projectChat(input(rows));

    expect(result.readMarkers).toEqual({ owner: 2, member: 4 });
    expect(result.counters.rejected).toBe(1);
  });

  test("a reference to a later message is rejected", () => {
    const result = projectChat(input([
      row(1, owner, wire(1, "edit", { target: "event-00000002", text: "edit" })),
      row(2, member, wire(2, "message", { text: "later" })),
    ]));
    expect(result.counters.rejected).toBe(1);
    expect(result.timeline.map((item) => item.text)).toEqual(["later"]);
  });

  test("the old m<n> reference form is rejected", () => {
    const result = projectChat(input([
      row(3, member, wire(3, "message", { text: "target" })),
      row(4, owner, wire(4, "reaction", { target: "m3", emoji: "👍", active: true })),
    ]));
    expect(result.counters.rejected).toBe(1);
    expect(result.reactions).toEqual({});
  });

  test("reply references must point to an earlier message", () => {
    const result = projectChat(input([
      row(1, member, wire(1, "message", {
        text: "reply",
        replyTo: { eventId: "future-message", quote: "later" },
      })),
      row(2, member, message("future-message", "target")),
    ]));
    expect(result.counters.rejected).toBe(1);
    expect(result.timeline.map((item) => item.text)).toEqual(["target"]);
  });
});

describe("projectChat message changes", () => {
  test("author edits apply in ascending order, highest edit wins, other-author edits are rejected", () => {
    const target = "message-target";
    const result = projectChat(input([
      row(1, member, message(target, "original")),
      row(2, outsider, wire(2, "edit", { target, text: "unauthorized" })),
      row(3, member, wire(3, "edit", { target, text: "first edit" })),
      row(8, member, wire(8, "edit", { target, text: "last edit" })),
    ]));
    expect(result.timeline[0]).toMatchObject({ text: "last edit", edited: true });
    expect(result.counters.rejected).toBe(1);
  });

  test("author delete is final; edits after deletion are ignored; unknown targets are rejected", () => {
    const target = "delete-target";
    const result = projectChat(input([
      row(1, member, message(target, "secret")),
      row(2, member, wire(2, "delete", { target })),
      row(3, member, wire(3, "edit", { target, text: "resurrected" })),
      row(4, owner, wire(4, "delete", { target: "missing-reference" })),
    ]));
    expect(result.timeline[0]).toMatchObject({ text: "Nachricht gelöscht", deleted: true });
    expect(result.counters.rejected).toBe(1);
  });

  test.each([false, true])("owner moderation flag %s controls deletes by owner", (moderation) => {
    const target = "owned-message";
    const result = projectChat(withHeader([
      row(1, member, message(target, "keep or delete")),
      row(2, owner, wire(2, "delete", { target })),
    ], { moderation }));
    expect(result.timeline[0].deleted).toBe(moderation);
    expect(result.counters.rejected).toBe(moderation ? 0 : 1);
  });
});

describe("projectChat questions and votes (ADR-009)", () => {
  const target = "question-target";
  const question = (author: string) => row(1, author, message(target, "Wie geht Aufgabe 3?"));

  test("only the author marks a question, and the last state wins", () => {
    const result = projectChat(input([
      question(member),
      row(2, owner, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "question", { target, active: true })),
    ]));
    expect(result.questions).toEqual([target]);
    expect(result.counters.rejected).toBe(1);

    const unmarked = projectChat(input([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "question", { target, active: false })),
    ]));
    expect(unmarked.questions).toEqual([]);
  });

  describe("forum post votes", () => {
    const target = "post-target";
    const vote = (id: number, author: string, value?: 1 | -1, active = true) =>
      row(id, author, wire(id, "vote", { target, active, ...(value === undefined ? {} : { value }) }));
    const project = (rows: ProjectionRow[]) => projectChat({
      ...withHeader(rows, { kind: "forum-post" }),
      participants: [owner, member, "third"],
      selfUserid: owner,
    });

    test("counts up, down and legacy votes, switching and removing per author", () => {
      const body = row(1, member, message(target, "Post"));
      expect(project([body, vote(2, owner), vote(3, "third", -1)]).forumVotes?.[target])
        .toEqual({ up: 1, down: 1, score: 0, ownVote: 1 });
      expect(project([body, vote(2, owner), vote(3, "third", -1), vote(4, owner, -1)]).forumVotes?.[target])
        .toEqual({ up: 0, down: 2, score: -2, ownVote: -1 });
      expect(project([body, vote(2, owner, -1), vote(3, owner, -1, false)]).forumVotes?.[target])
        .toEqual({ up: 0, down: 0, score: 0, ownVote: null });
    });

    test("rejects self votes and outsiders, but accepts membership at the row", () => {
      const result = project([
        row(1, member, message(target, "Post")),
        vote(2, member, 1),
        vote(3, outsider, -1),
        row(4, outsider, wire(4, "joined")),
        vote(5, outsider, -1),
      ]);
      expect(result.counters.rejected).toBe(2);
      expect(result.forumVotes?.[target]).toEqual({ up: 0, down: 1, score: -1, ownVote: null });
    });
  });

  test("votes are last-event-wins per person, without own votes and outsiders", () => {
    const result = projectChat(input([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, owner, wire(3, "vote", { target, active: true })),
      row(4, owner, wire(4, "vote", { target, active: true })),
      row(5, member, wire(5, "vote", { target, active: true })),
      row(6, outsider, wire(6, "vote", { target, active: true })),
    ]));
    expect(result.votes[target]).toEqual([owner]);
    expect(result.counters.rejected).toBe(2);

    const withdrawn = projectChat(input([
      question(member),
      row(2, owner, wire(2, "vote", { target, active: true })),
      row(3, owner, wire(3, "vote", { target, active: false })),
    ]));
    expect(withdrawn.votes[target]).toBeUndefined();
  });

  test("a deleted message is no question, also when deleted after marking", () => {
    const result = projectChat(input([
      question(member),
      row(2, member, wire(2, "question", { target, active: true })),
      row(3, member, wire(3, "delete", { target })),
      row(4, member, wire(4, "question", { target, active: true })),
    ]));
    expect(result.questions).toEqual([]);
  });

  test("lists questions oldest message first, whatever the order of the marks", () => {
    const result = projectChat(input([
      row(1, member, message("first-question", "Erste")),
      row(2, owner, message("second-question", "Zweite")),
      row(3, owner, wire(3, "question", { target: "second-question", active: true })),
      row(4, member, wire(4, "question", { target: "first-question", active: true })),
    ]));
    expect(result.questions).toEqual(["first-question", "second-question"]);
  });
});

describe("projectChat reminders (ADR-013)", () => {
  const rid = "reminder-0001";
  const due = Date.UTC(2026, 11, 12, 13, 0);
  const reminder = (patch: Record<string, unknown> = {}) => ({ rid, title: "Abgabe Versuch 2", due, state: "open", ...patch });

  test("every participant may change a reminder and the last event wins", () => {
    const result = projectChat(input([
      row(1, member, wire(1, "reminder", reminder({ note: "Raum B 104" }))),
      row(2, owner, wire(2, "reminder", reminder({ title: "Abgabe Versuch 2 (neu)", state: "done" }))),
      row(3, outsider, wire(3, "reminder", reminder({ state: "deleted" }))),
    ]));
    expect(result.reminders).toEqual([{
      rid, title: "Abgabe Versuch 2 (neu)", due, note: null, done: true, createdBy: member, changedBy: owner,
    }]);
    expect(result.counters.rejected).toBe(1);
    expect(result.timeline).toEqual([]);
  });

  test("hides deleted reminders and sorts the rest by due time", () => {
    const result = projectChat(input([
      row(1, member, wire(1, "reminder", reminder({ rid: "later-0001", due: due + 1000 }))),
      row(2, member, wire(2, "reminder", reminder())),
      row(3, member, wire(3, "reminder", reminder({ rid: "gone-00001" }))),
      row(4, owner, wire(4, "reminder", reminder({ rid: "gone-00001", state: "deleted" }))),
    ]));
    expect(result.reminders.map((entry) => entry.rid)).toEqual([rid, "later-0001"]);
  });

  test("rejects malformed reminders", () => {
    const result = projectChat(input([
      row(1, member, wire(1, "reminder", reminder({ title: "  " }))),
      row(2, member, wire(2, "reminder", reminder({ due: 1.5 }))),
      row(3, member, wire(3, "reminder", reminder({ state: "later" }))),
      row(4, member, wire(4, "reminder", reminder({ note: "x".repeat(301) }))),
    ]));
    expect(result.reminders).toEqual([]);
  });
});

describe("projectChat reactions and tags", () => {
  test("reaction on/off is last-event-wins, supports several emoji, and rejects outsiders", () => {
    const target = "react-target";
    const result = projectChat(input([
      row(1, member, message(target, "hello")),
      row(2, member, wire(2, "reaction", { target, emoji: "👍", active: true })),
      row(3, member, wire(3, "reaction", { target, emoji: "⭐", active: true })),
      row(4, member, wire(4, "reaction", { target, emoji: "👍", active: false })),
      row(5, outsider, wire(5, "reaction", { target, emoji: "❤️", active: true })),
    ]));
    expect(result.reactions[target]).toEqual({ "⭐": [member] });
    expect(result.counters.rejected).toBe(1);
  });

  test("tag identity is case-insensitive and removes deactivate it", () => {
    const target = "tag-target";
    const result = projectChat(input([
      row(1, member, message(target, "hello")),
      row(2, member, wire(2, "tag", { target, tag: " Café   Club ", active: true })),
      row(3, member, wire(3, "tag", { target, tag: "CAFÉ Club", active: true })),
      row(4, member, wire(4, "tag", { target, tag: "café club", active: false })),
    ]));
    expect(result.tags[target]).toEqual([]);
  });

  test("active tag identity retains the latest display spelling", () => {
    const target = "tag-spelling-target";
    const result = projectChat(input([
      row(1, member, message(target, "hello")),
      row(2, member, wire(2, "tag", { target, tag: "Projekt A", active: true })),
      row(3, member, wire(3, "tag", { target, tag: "PROJEKT   A", active: true })),
    ]));
    expect(result.tags[target]).toEqual([{ key: "projekt a", display: "PROJEKT A" }]);
  });

  test("tags enforce the 20-tag cap and reject outsiders", () => {
    const target = "tag-cap-target";
    const rows = [row(1, member, message(target, "hello"))];
    for (let index = 0; index < 21; index += 1) {
      rows.push(row(index + 2, member, wire(index + 2, "tag", { target, tag: `Tag ${index}`, active: true })));
    }
    rows.push(row(23, outsider, wire(23, "tag", { target, tag: "outsider", active: true })));
    const result = projectChat(input(rows));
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
    const result = projectChat(input(rows));
    expect(result.timeline.filter((item) => item.kind === "message").map((item) => item.participation))
      .toEqual(["unverified", "outsider", "unverified"]);
    expect(result.timeline.find((item) => item.serverId === 2)?.participation).toBe("unverified");
    expect(result.timeline.filter((item) => item.kind === "system").map((item) => item.serverId))
      .toEqual([2, 5, 7]);
  });

  test("plain rows are hidden and counted, outsider events collapse into a group", () => {
    const result = projectChat(input([
      row(1, outsider, "plain outsider"),
      row(2, outsider, wire(2, "message", { text: "outsider event" })),
      row(3, member, "plain member"),
      row(4, member, null),
      row(5, outsider, wire(5, "message", { text: "second outsider event" })),
    ]));
    expect(result.counters.plain).toBe(3);
    expect(result.timeline.map((item) => item.serverId)).toEqual([2, 5]);
    expect(result.timeline.map((item) => item.outsiderGroup)).toEqual([
      { id: 2, count: 2 },
      { id: 2, count: 2 },
    ]);
  });

  test("undecodable and newer-version rows are visible; unknown and rejected events are hidden", () => {
    const result = projectChat(input([
      row(1, member, "cc1.!"),
      row(2, member, "cc2.e30"),
      row(3, member, wire(3, "future.feature", { stuff: true })),
      row(4, member, wire(4, "message", { text: "   " })),
      row(5, member, wire(5, "message", { text: "visible" })),
    ]));
    expect(result.timeline.map((item) => item.kind)).toEqual(["unreadable", "newer-version", "message"]);
    expect(result.counters).toEqual({
      undecodable: 1, newerVersion: 1, unknownType: 1, rejected: 1, duplicates: 0, plain: 0,
    });
  });

  test("only the owner can rename the chat", () => {
    const result = projectChat(input([
      row(1, outsider, wire(1, "chat.rename", { name: "forged" })),
      row(2, owner, wire(2, "chat.rename", { name: "New name" })),
      row(3, owner, wire(3, "chat.rename", { name: "Latest name" })),
    ]));
    expect(result.displayName).toBe("Latest name");
    expect(result.counters.rejected).toBe(1);
  });

  test("personal chats accept preferences only from the owner when selfUserid matches", () => {
    const personal = { ...input([]).chat, name: headerName({ kind: "personal", name: "Cloud-Sync" }) };
    const rows = [
      row(1, owner, wire(1, "preference.set", { key: "mute", chatId: 7, value: true })),
      row(2, member, wire(2, "preference.set", { key: "mute", value: false })),
    ];
    const result = projectChat(input(rows, { chat: personal }));
    expect(result.preferences).toEqual({ mute: { "7": true } });
    expect(result.counters.rejected).toBe(1);
    const otherSelf = projectChat(input(rows.slice(0, 1), { chat: personal, selfUserid: member }));
    expect(otherSelf.preferences).toEqual({});
    expect(otherSelf.counters.rejected).toBe(1);
    const ignoredOutsidePersonal = projectChat(input([
      row(1, owner, wire(1, "preference.set", { key: "mute", value: true })),
    ]));
    expect(ignoredOutsidePersonal.preferences).toEqual({});
    expect(ignoredOutsidePersonal.counters.rejected).toBe(0);
  });

  test("personal chats interpret only preference.set and reject every other known event", () => {
    const personal = { ...input([]).chat, name: headerName({ kind: "personal", name: "Cloud-Sync" }) };
    const rows = [
      row(1, owner, wire(1, "message", { text: "hello" })),
      row(2, owner, wire(2, "reaction", { target: "event-00000001", emoji: "👍", active: true })),
      row(3, owner, wire(3, "tag", { target: "event-00000001", tag: "Projekt A", active: true })),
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
    const personal = { ...input([]).chat, name: headerName({ kind: "personal", name: "Cloud-Sync" }) };
    const result = projectChat(input([row(1, owner, wire(1, "future.type", { a: 1 }))], { chat: personal }));
    expect(result.timeline).toEqual([]);
    expect(result.counters).toEqual({ ...noCounters, unknownType: 1 });
  });

  test("projection is deterministic and does not mutate its input", () => {
    const source = input([
      row(2, outsider, "plain outsider"),
      row(1, member, wire(1, "message", { text: "hello" })),
    ]);
    const before = structuredClone(source);
    expect(projectChat(source)).toEqual(projectChat(source));
    expect(source).toEqual(before);
  });
});

describe("projectChat system events (ADR-013/014)", () => {
  function withSystemPurpose(
    rows: ProjectionRow[],
    purpose: "admin" | "profiles",
  ): ProjectChatInput {
    return input(rows, {
      chat: { ...input(rows).chat, name: systemHeaderName(purpose) },
      registeredSettings: {
        support_url: (value) => typeof value === "string",
      },
    });
  }

  test("admin owner is always admin; grants and revokes apply in order to equal admins", () => {
    const result = projectChat(withSystemPurpose([
      row(1, member, wire(1, "role.grant", { userid: "abcdit01" })),
      row(2, owner, wire(2, "role.grant", { userid: "abcdit01" })),
      row(3, "abcdit01", wire(3, "registry.set", { key: "support_url", value: "first" })),
      row(4, "abcdit01", wire(4, "role.revoke", { userid: owner })),
      row(5, owner, wire(5, "role.grant", { userid: "efghit02" })),
      row(6, "abcdit01", wire(6, "role.revoke", { userid: "efghit02" })),
      row(7, member, wire(7, "registry.set", { key: "support_url", value: "unauthorized" })),
      row(8, owner, wire(8, "registry.set", { key: "support_url", value: "last" })),
    ], "admin"));

    expect(result.admins).toEqual(["abcdit01", owner]);
    expect(result.settings).toEqual({ support_url: "last" });
    expect(result.displayName).toBe("admin");
    expect(result.counters.rejected).toBe(3);
  });

  test("admin registered settings are validated and projected", () => {
    const result = projectChat(withSystemPurpose([
      row(1, owner, wire(1, "registry.set", { key: "support_url", value: "https://example.test" })),
      row(2, owner, wire(2, "registry.set", { key: "support_url", value: 42 })),
    ], "admin"));

    expect(result.settings).toEqual({ support_url: "https://example.test" });
    expect(result.counters.rejected).toBe(1);
  });

  test("admin and profile events are rejected outside their matching system purpose", () => {
    const result = projectChat(withSystemPurpose([
      row(1, owner, wire(1, "role.grant", { userid: "abcdit01" })),
    ], "profiles"));
    const otherResult = projectChat(withSystemPurpose([
      row(1, owner, wire(1, "profile.set", { key: "status", value: "wrong chat" })),
    ], "admin"));

    expect(result.admins).toEqual([]);
    expect(result.counters.rejected).toBe(1);
    expect(otherResult.userMetadata).toEqual({});
    expect(otherResult.counters.rejected).toBe(1);
    const regularChat = projectChat(input([
      row(1, owner, wire(1, "role.grant", { userid: "abcdit01" })),
    ]));
    expect(regularChat.counters.rejected).toBe(1);
  });

  test("profile fields are author-only and last-write-wins; avatars require photo data", () => {
    const result = projectChat(withSystemPurpose([
      row(1, member, wire(1, "profile.set", { key: "status", value: "first" })),
      row(2, member, wire(2, "profile.set", { key: "status", value: "latest" })),
      row(3, member, wire(3, "profile.set", { key: "bio", value: "About me" })),
      row(4, member, wire(4, "avatar"), "photo-1"),
      row(5, outsider, wire(5, "avatar"), "photo-outsider"),
      row(6, member, wire(6, "avatar")),
      row(7, member, wire(7, "avatar", { remove: true })),
    ], "profiles"));

    expect(result.userMetadata).toEqual({
      member: { status: "latest", bio: "About me", avatarPhotoId: null },
      outsider: { avatarPhotoId: "photo-outsider" },
    });
    expect(result.counters.rejected).toBe(1);
  });
});
