/** @jest-environment node */

import { buildChatName, encodeEvent, projectChat } from "../../envelope";
import type { ChatRow, RawMessage } from "../../storage/types";
import { toProjectionInput } from "../strictChat";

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
