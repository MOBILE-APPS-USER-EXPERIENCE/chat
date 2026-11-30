/** @jest-environment node */

import { buildChatName, encodeEvent, projectChat } from "../../envelope";
import type { ProjectionRow } from "../../envelope";
import type { ChatRow, OutboxRow, RawMessage } from "../../storage/types";
import {
  appendPendingRows,
  lastVisibleMessage,
  needsJoinedEvent,
  strictChatName,
  toProjectionInput,
  upgradeBlocker,
} from "../strictChat";

const owner = "abcdit01";
const member = "efghit02";
const outsider = "ijklit03";

const chat = (overrides: Partial<ChatRow> = {}): ChatRow => ({
  id: 42,
  name: buildChatName("Seed Strict", { kind: "group", moderation: false }),
  visibility: "private",
  directchat: false,
  role: "owner",
  joined: true,
  ownerUserid: owner,
  firstSeenAt: 1,
  missingSince: null,
  goneAt: null,
  strictUpgrade: null,
  syncedAt: 1,
  polledUpTo: 0,
  lastPolledAt: null,
  ...overrides,
});

const row = (id: number, userid: string, text: string | null): RawMessage => ({
  chatId: 42,
  id,
  userid,
  userNick: null,
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: 1000 + id,
  receivedAt: 2000 + id,
  important: false,
  text,
  photoId: null,
  fileId: null,
  position: null,
});

const event = (id: string, type: string, payload: Record<string, unknown> = {}): string =>
  encodeEvent({ id, type, payload });

const outboxRow = (
  clientMessageId: string,
  text: string | null,
  overrides: Partial<OutboxRow> = {},
): OutboxRow => ({
  chatId: 42,
  text,
  important: false,
  photoUri: null,
  fileUri: null,
  position: null,
  clientMessageId,
  status: "pending",
  attempts: 0,
  nextRetryAt: null,
  lastError: null,
  createdAt: 3000,
  ...overrides,
});

/** The projection input of the strict test chat with the given rows and pending outbox rows. */
function projectWithPending(
  rows: RawMessage[],
  outbox: readonly OutboxRow[],
  selfUserid = owner,
) {
  const base = toProjectionInput({
    chat: chat(),
    members: [
      { userid: owner, role: "owner" },
      { userid: member, role: "member" },
    ],
    rows,
    selfUserid,
  });
  const appended = appendPendingRows(base.rows, outbox, selfUserid);
  return {
    appended,
    result: projectChat({ ...base, rows: appended.rows }),
  };
}

describe("strictChatName", () => {
  const group = { kind: "group", moderation: false } as const;

  test("strips angle brackets and collapses whitespace", () => {
    expect(strictChatName("  <Test>\n  Chat  ", group)).toBe(
      buildChatName("Test Chat", group),
    );
  });

  test("clips to 100 units without splitting a surrogate pair", () => {
    const name = strictChatName("a".repeat(99) + "😀", group);
    expect(name).toBe(buildChatName("a".repeat(99), group));

    const exact = strictChatName("a".repeat(100), group);
    expect(exact).toBe(buildChatName("a".repeat(100), group));
  });

  test("rejects a name with fewer than two characters left", () => {
    expect(() => strictChatName(" <> ", group)).toThrow(Error);
    expect(() => strictChatName("a", group)).toThrow(Error);
  });

  test("keeps the header of the given kind", () => {
    const direct = { kind: "direct", moderation: false } as const;
    expect(strictChatName("Luka – Jana", direct)).toBe(
      buildChatName("Luka – Jana", direct),
    );
  });
});

describe("toProjectionInput", () => {
  test("excludes invited members from the participants", () => {
    const input = toProjectionInput({
      chat: chat(),
      members: [
        { userid: owner, role: "owner" },
        { userid: member, role: "member" },
        { userid: outsider, role: "invited" },
      ],
      rows: [],
      selfUserid: owner,
    });
    expect(input.participants).toEqual([owner, member]);
  });

  test("maps rows to serverId, author and text, keeping null text", () => {
    const input = toProjectionInput({
      chat: chat(),
      members: [{ userid: owner, role: "owner" }],
      rows: [row(1, owner, null), row(2, owner, "Hallo")],
      selfUserid: owner,
    });
    expect(input.rows).toEqual([
      { serverId: 1, author: owner, text: null },
      { serverId: 2, author: owner, text: "Hallo" },
    ]);
  });

  test("keeps the author case as stored and copies the chat fields", () => {
    const input = toProjectionInput({
      chat: chat({ id: 7, visibility: "public" }),
      members: [],
      rows: [row(1, "AbCdIt01", "x")],
      selfUserid: owner,
    });
    expect(input.rows[0].author).toBe("AbCdIt01");
    expect(input.chat).toEqual({
      id: 7,
      name: chat().name,
      ownerUserid: owner,
      directchat: false,
      visibility: "public",
    });
    expect(input.selfUserid).toBe(owner);
  });
});

describe("appendPendingRows", () => {
  const hello = "event-hello-0001";
  const baseRows = [
    row(1, owner, event("event-joined-a1", "joined")),
    row(2, member, event("event-joined-b1", "joined")),
    row(3, owner, event(hello, "message", { text: "Hallo" })),
  ];

  test("appends a pending message after the real rows with its marker data", () => {
    const pendingId = "event-pending-01";
    const { appended, result } = projectWithPending(baseRows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Noch unterwegs" })),
    ]);

    expect(appended.pending).toEqual([
      {
        serverId: 4,
        clientMessageId: pendingId,
        eventType: "message",
        status: "pending",
        lastError: null,
        createdAt: 3000,
      },
    ]);
    expect(result.timeline.map((item) => item.serverId)).toEqual([1, 2, 3, 4]);
    expect(result.timeline[3]).toMatchObject({
      serverId: 4,
      kind: "message",
      author: owner,
      eventId: pendingId,
      source: "event",
      text: "Noch unterwegs",
    });
  });

  test("applies a pending reaction and a pending tag to a real message", () => {
    const { result } = projectWithPending(baseRows, [
      outboxRow("event-pending-r1", event("event-pending-r1", "reaction", {
        target: hello, emoji: "👍", active: true,
      })),
      outboxRow("event-pending-t1", event("event-pending-t1", "tag", {
        target: hello, tag: "Prüfung", active: true,
      })),
    ]);

    expect(result.reactions[hello]).toEqual({ "👍": [owner] });
    expect(result.tags[hello]).toEqual([{ key: "prüfung", display: "Prüfung" }]);
    expect(result.timeline.map((item) => item.serverId)).toEqual([1, 2, 3]);
  });

  test("applies a pending edit of an own message", () => {
    const { result } = projectWithPending(baseRows, [
      outboxRow("event-pending-e1", event("event-pending-e1", "edit", {
        target: hello, text: "Hallo (bearbeitet)",
      })),
    ]);

    expect(result.timeline.find((item) => item.serverId === 3)).toMatchObject({
      text: "Hallo (bearbeitet)",
      edited: true,
    });
  });

  test("applies a pending edit and a pending delete to an own pending message", () => {
    const pendingId = "event-pending-08";
    const edited = projectWithPending(baseRows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Alt" })),
      outboxRow("event-pending-e2", event("event-pending-e2", "edit", {
        target: pendingId, text: "Neu",
      })),
    ]);
    expect(edited.result.timeline.find((item) => item.eventId === pendingId)).toMatchObject({
      text: "Neu",
      edited: true,
      deleted: false,
    });

    const deleted = projectWithPending(baseRows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Alt" })),
      outboxRow("event-pending-d2", event("event-pending-d2", "delete", { target: pendingId })),
    ]);
    expect(deleted.result.timeline.find((item) => item.eventId === pendingId)).toMatchObject({
      text: "Nachricht gelöscht",
      deleted: true,
    });
  });

  test("keeps the replyTo of a pending message when only its text is rewritten", () => {
    const pendingId = "event-pending-09";
    const replyTo = { eventId: hello, quote: "Hallo" };
    const { result } = projectWithPending(baseRows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Neu", replyTo })),
    ]);
    expect(result.timeline.find((item) => item.eventId === pendingId)).toMatchObject({
      text: "Neu",
      replyTo: hello,
    });
  });

  test("resolves a pending reaction that targets an own pending message by its event id", () => {
    const pendingId = "event-pending-02";
    const { result } = projectWithPending(baseRows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Neu" })),
      outboxRow("event-pending-r2", event("event-pending-r2", "reaction", {
        target: pendingId, emoji: "🎉", active: true,
      })),
    ]);

    expect(result.reactions[pendingId]).toEqual({ "🎉": [owner] });
    expect(result.counters.rejected).toBe(0);
  });

  test("shows exactly one item when the real row with the same (author, event id) is present", () => {
    const pendingId = "event-pending-03";
    const rows = [
      ...baseRows,
      row(4, owner, event(pendingId, "message", { text: "Angekommen" })),
    ];
    const { result } = projectWithPending(rows, [
      outboxRow(pendingId, event(pendingId, "message", { text: "Angekommen" })),
    ]);

    const items = result.timeline.filter((item) => item.eventId === pendingId);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ serverId: 4, source: "event" });
    expect(result.counters.duplicates).toBe(1);
  });

  test("collapses pending rows of an outsider self without crashing", () => {
    const pendingId = "event-pending-04";
    const { result } = projectWithPending(
      baseRows,
      [outboxRow(pendingId, event(pendingId, "message", { text: "Von außen" }))],
      outsider,
    );

    const item = result.timeline.find((entry) => entry.eventId === pendingId);
    expect(item).toMatchObject({ participation: "outsider", kind: "message" });
    expect(item?.outsiderGroup).toEqual({ id: 4, count: 1 });
  });

  test("skips rows without text and does not mutate its inputs", () => {
    const rows: ProjectionRow[] = [{ serverId: 7, author: owner, text: "x" }];
    const outbox = [
      outboxRow("event-pending-05", null),
      outboxRow("event-pending-06", event("event-pending-06", "message", { text: "y" })),
    ];
    const snapshotRows = JSON.parse(JSON.stringify(rows)) as ProjectionRow[];
    const snapshotOutbox = JSON.parse(JSON.stringify(outbox)) as OutboxRow[];

    const { rows: appended, pending } = appendPendingRows(rows, outbox, owner);

    // The virtual id uses the row's index in the given outbox order, so the skipped row leaves a gap.
    expect(appended).toEqual([
      { serverId: 7, author: owner, text: "x" },
      { serverId: 9, author: owner, text: outbox[1].text },
    ]);
    expect(pending.map((entry) => entry.serverId)).toEqual([9]);
    expect(rows).toEqual(snapshotRows);
    expect(outbox).toEqual(snapshotOutbox);
  });

  test("reports a null event type for a row that does not decode", () => {
    const { pending } = appendPendingRows([], [outboxRow("event-pending-07", "kein Ereignis")], owner);
    expect(pending[0]).toMatchObject({ eventType: null, serverId: 1 });
  });
});

describe("lastVisibleMessage", () => {
  const hello = "event-hello-0001";
  const baseRows = [
    row(1, owner, event("event-joined-a1", "joined")),
    row(2, member, event("event-joined-b1", "joined")),
    row(3, owner, event(hello, "message", { text: "Hallo" })),
  ];

  function last(rows: RawMessage[]) {
    return lastVisibleMessage(projectChat(toProjectionInput({
      chat: chat(),
      members: [
        { userid: owner, role: "owner" },
        { userid: member, role: "member" },
      ],
      rows,
      selfUserid: owner,
    })));
  }

  test("returns the newest message item and ignores system lines", () => {
    expect(last(baseRows)).toMatchObject({ serverId: 3, kind: "message", text: "Hallo" });
  });

  test("returns the edited text of the newest message", () => {
    const rows = [
      ...baseRows,
      row(4, owner, event("event-edit-a01", "edit", { target: hello, text: "Hallo (bearbeitet)" })),
    ];
    expect(last(rows)).toMatchObject({ serverId: 3, text: "Hallo (bearbeitet)", edited: true });
  });

  test("skips a deleted message and falls back to the older visible one", () => {
    const rows = [
      ...baseRows,
      row(4, member, event("event-doomed-01", "message", { text: "Weg damit" })),
      row(5, member, event("event-delete-01", "delete", { target: "event-doomed-01" })),
    ];
    expect(last(rows)).toMatchObject({ serverId: 3, text: "Hallo" });
  });

  test("skips an outsider message", () => {
    const rows = [
      ...baseRows,
      row(4, outsider, event("event-outsider1", "message", { text: "Von außen" })),
    ];
    expect(last(rows)).toMatchObject({ serverId: 3, text: "Hallo" });
  });

  test("counts a plain row of another client", () => {
    const rows = [...baseRows, row(4, member, "Plain Nachricht")];
    expect(last(rows)).toMatchObject({ serverId: 4, source: "plain", text: "Plain Nachricht" });
  });

  test("returns null when no visible message exists", () => {
    expect(last([row(1, owner, event("event-joined-a1", "joined"))])).toBeNull();
  });
});

describe("needsJoinedEvent", () => {
  const joined = (id: number, userid: string) =>
    row(id, userid, event(`event-joined-${id}`, "joined"));
  const left = (id: number, userid: string) =>
    row(id, userid, event(`event-left-${id}`, "left"));

  function needs(rows: RawMessage[], outbox: readonly OutboxRow[] = [], selfUserid = owner) {
    const projection = projectChat(
      toProjectionInput({
        chat: chat(),
        members: [
          { userid: owner, role: "owner" },
          { userid: member, role: "member" },
        ],
        rows,
        selfUserid,
      }),
    );
    return needsJoinedEvent({ projection, selfUserid, outbox });
  }

  test("is true when the user has no system item at all", () => {
    expect(needs([row(1, member, event("event-msg-1", "message", { text: "Hallo" }))])).toBe(true);
  });

  test("is false when the last own system item is joined", () => {
    expect(needs([joined(1, owner), joined(2, member)])).toBe(false);
  });

  test("is true when the last own system item is left", () => {
    expect(needs([joined(1, owner), left(2, owner)])).toBe(true);
  });

  test("is false after a rejoin", () => {
    expect(needs([joined(1, owner), left(2, owner), joined(3, owner)])).toBe(false);
  });

  test("ignores the system items of other users", () => {
    expect(needs([joined(1, member), left(2, member)])).toBe(true);
  });

  test("compares the author case-insensitively", () => {
    expect(needs([joined(1, owner.toUpperCase())])).toBe(false);
  });

  test("is false when a queued outbox row is a joined event", () => {
    const pendingId = "event-pending-joined";
    expect(
      needs([], [outboxRow(pendingId, event(pendingId, "joined"))]),
    ).toBe(false);
  });

  test("ignores queued rows that are not joined events", () => {
    const pendingId = "event-pending-msg";
    expect(
      needs([], [outboxRow(pendingId, event(pendingId, "message", { text: "Hallo" }))]),
    ).toBe(true);
  });
});

describe("upgradeBlocker", () => {
  test("allows an active, owned, foreign chat", () => {
    expect(upgradeBlocker(chat({ name: "Normal" }))).toBeNull();
  });

  test("refuses chat 0 first", () => {
    expect(upgradeBlocker(chat({ id: 0, name: "Normal" }))).toBe("main_chat");
    expect(upgradeBlocker(chat({ id: 0, role: "member" }))).toBe("main_chat");
  });

  test("refuses a chat the user does not own", () => {
    expect(upgradeBlocker(chat({ role: "member", name: "Normal" }))).toBe("not_owner");
    expect(upgradeBlocker(chat({ role: "invited", name: "Normal" }))).toBe("not_owner");
  });

  test("refuses an owner role without a server owner userid", () => {
    expect(upgradeBlocker(chat({ ownerUserid: null, name: "Normal" }))).toBe("not_owner");
  });

  test("refuses a chat that is not active", () => {
    expect(upgradeBlocker(chat({ joined: false, name: "Normal" }))).toBe("not_active");
    expect(upgradeBlocker(chat({ missingSince: 5, name: "Normal" }))).toBe("not_active");
    expect(upgradeBlocker(chat({ goneAt: 5, name: "Normal" }))).toBe("not_active");
  });

  test("refuses a chat that is already strict by header or by upgrade", () => {
    expect(upgradeBlocker(chat())).toBe("already_strict");
    expect(
      upgradeBlocker(
        chat({
          name: "Normal",
          strictUpgrade: { fromId: 3, kind: "group", moderation: false },
        }),
      ),
    ).toBe("already_strict");
  });

  test("reports the most specific reason when several apply", () => {
    expect(
      upgradeBlocker(chat({ id: 0, role: "member", joined: false })),
    ).toBe("main_chat");
    expect(
      upgradeBlocker(chat({ role: "member", joined: false })),
    ).toBe("not_owner");
    expect(
      upgradeBlocker(chat({ joined: false })),
    ).toBe("not_active");
  });
});

describe("toProjectionInput with projectChat", () => {
  test("projects a realistic strict chat log into the timeline and counters", () => {
    const hello = "event-hello-0001";
    const answer = "event-answer-002";
    const doomed = "event-doomed-003";
    const rows = [
      row(1, owner, event("event-joined-a1", "joined")),
      row(2, member, event("event-joined-b1", "joined")),
      row(3, owner, event(hello, "message", { text: "Hallo aus dem strikten Chat" })),
      row(4, member, event(answer, "message", {
        text: 'Antwort von B mit "Anführungszeichen"',
        replyTo: { eventId: hello, quote: "Hallo aus dem strikten Chat" },
      })),
      row(5, member, event("event-react-b01", "reaction", { target: hello, emoji: "👍", active: true })),
      row(6, owner, event("event-react-a01", "reaction", { target: answer, emoji: "❤️", active: true })),
      row(7, owner, event("event-tag-a001", "tag", { target: hello, tag: "Prüfung", active: true })),
      row(8, member, event("event-tag-b001", "tag", { target: hello, tag: "PRÜFUNG", active: true })),
      row(9, owner, event("event-edit-a01", "edit", { target: hello, text: "Hallo (bearbeitet)" })),
      row(10, member, event(doomed, "message", { text: "Diese Nachricht wird gelöscht" })),
      row(11, member, event("event-delete-1", "delete", { target: doomed })),
      row(12, member, "Plain Nachricht von einem anderen Client"),
      row(13, outsider, event("event-outsider1", "message", { text: "Nicht-Mitglied" })),
      row(14, owner, "cc1.!!!kaputt"),
      row(15, owner, "cc2.e30"),
      row(16, owner, event("event-future-1", "future.thing", { x: 1 })),
      row(17, owner, event("event-rename-1", "chat.rename", { name: "Seed Strict (umbenannt)" })),
    ];

    const result = projectChat(toProjectionInput({
      chat: chat(),
      members: [
        { userid: owner, role: "owner" },
        { userid: member, role: "member" },
      ],
      rows,
      selfUserid: owner,
    }));

    expect(result.mode).toBe("strict");
    expect(result.displayName).toBe("Seed Strict (umbenannt)");
    expect(result.timeline.map((item) => [item.serverId, item.kind])).toEqual([
      [1, "system"],
      [2, "system"],
      [3, "message"],
      [4, "message"],
      [10, "message"],
      [12, "message"],
      [13, "message"],
      [14, "unreadable"],
      [15, "newer-version"],
      [17, "system"],
    ]);
    expect(result.timeline.find((item) => item.serverId === 3)).toMatchObject({
      text: "Hallo (bearbeitet)",
      edited: true,
      deleted: false,
      source: "event",
      participation: "verified",
    });
    expect(result.timeline.find((item) => item.serverId === 10)).toMatchObject({
      text: "Nachricht gelöscht",
      deleted: true,
    });
    expect(result.timeline.find((item) => item.serverId === 12)).toMatchObject({
      source: "plain",
      displayLabel: "Fremd-Client, nicht verifiziert",
    });
    expect(result.timeline.find((item) => item.serverId === 13)?.outsiderGroup).toEqual({ id: 13, count: 1 });
    expect(result.timeline.find((item) => item.serverId === 17)).toMatchObject({
      systemEvent: "chat.rename",
      renamedTo: "Seed Strict (umbenannt)",
    });
    expect(result.reactions[hello]).toEqual({ "👍": [member] });
    expect(result.reactions[answer]).toEqual({ "❤️": [owner] });
    expect(result.tags[hello]).toEqual([{ key: "prüfung", display: "PRÜFUNG" }]);
    expect(result.counters).toEqual({
      undecodable: 1,
      newerVersion: 1,
      unknownType: 1,
      rejected: 0,
      duplicates: 0,
    });
  });
});
