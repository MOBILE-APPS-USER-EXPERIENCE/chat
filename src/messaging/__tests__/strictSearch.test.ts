/** @jest-environment node */

import { buildChatName, encodeEvent } from "../../envelope";
import type { ChatRow, MessageTagRow, RawMessage } from "../../storage/types";
import { normalizeSearchText } from "../../utils/search-text";
import { ProjectionMemo, projectChatMemoized } from "../projectionMemo";
import { toProjectionInput } from "../strictChat";
import { searchStrictChat } from "../strictSearch";

const owner = "abcdit01";
const member = "efghit02";
const outsider = "ijklit03";

const chat: ChatRow = {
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
};

const members = [
  { userid: owner, role: "owner" as const },
  { userid: member, role: "member" as const },
];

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

const joined = [
  row(1, owner, event("event-joined-a1", "joined")),
  row(2, member, event("event-joined-b1", "joined")),
];

function search(rows: RawMessage[], query: string, tags: MessageTagRow[] = []) {
  const projection = projectChatMemoized({
    chat,
    members,
    rows,
    selfUserid: owner,
    input: toProjectionInput({ chat, members, rows, selfUserid: owner }),
    memo: new ProjectionMemo(),
  });
  return searchStrictChat({
    chat,
    projection,
    rows,
    tags,
    term: normalizeSearchText(query),
  });
}

/** One `origin = 'event'` tag row, as the projection service writes it. */
function tagRow(target: string, display: string): MessageTagRow {
  return {
    chatId: chat.id,
    target,
    tagKey: display.toLowerCase(),
    display,
    origin: "event",
    updatedAt: 0,
  };
}

describe("searchStrictChat", () => {
  test("does not find a deleted message", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-doomed-01", "message", { text: "Geheimer Plan" })),
      row(4, member, event("event-delete-01", "delete", { target: "event-doomed-01" })),
    ];
    expect(search(rows, "geheimer")).toEqual([]);
  });

  test("finds an edited message by its new text and not by the old one", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0001", "message", { text: "Alter Text" })),
      row(4, member, event("event-edit-001", "edit", { target: "event-msg-0001", text: "Neuer Text" })),
    ];
    expect(search(rows, "alter")).toEqual([]);
    const hits = search(rows, "neuer");
    expect(hits.map((hit) => [hit.message.id, hit.body])).toEqual([[3, "Neuer Text"]]);
  });

  test("never matches the base64 of an envelope", () => {
    const encoded = event("event-msg-0002", "message", { text: "Hallo" });
    const rows = [...joined, row(3, member, encoded)];
    expect(search(rows, encoded.slice(4, 20))).toEqual([]);
    expect(search(rows, "cc1")).toEqual([]);
    expect(search(rows, "hallo").map((hit) => hit.message.id)).toEqual([3]);
  });

  test("matches the active tag displays of an event", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0003", "message", { text: "Ohne Stichwort" })),
      row(4, member, event("event-tag-0001", "tag", {
        target: "event-msg-0003", tag: "Prüfung", active: true,
      })),
    ];
    const hits = search(rows, "prüfung", [tagRow("event-msg-0003", "Prüfung")]);
    expect(hits.map((hit) => [hit.message.id, hit.tags, hit.body])).toEqual([
      [3, ["Prüfung"], "Ohne Stichwort"],
    ]);
  });

  test("takes tag hits from the tag table, not from the projection", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0006", "message", { text: "Ohne Stichwort" })),
    ];
    // No tag event in the log, but the table has a row: the table is the search source.
    expect(search(rows, "prüfung", [tagRow("event-msg-0006", "Prüfung")])
      .map((hit) => hit.message.id)).toEqual([3]);
    // A tag event in the log without a table row produces no tag hit.
    const withEvent = [
      ...rows,
      row(4, member, event("event-tag-0002", "tag", {
        target: "event-msg-0006", tag: "Prüfung", active: true,
      })),
    ];
    expect(search(withEvent, "prüfung")).toEqual([]);
  });

  test("maps an m<serverId> tag target to its message", () => {
    const rows = [...joined, row(3, member, "Plain Nachricht")];
    const hits = search(rows, "prüfung", [tagRow("m3", "Prüfung")]);
    expect(hits.map((hit) => [hit.message.id, hit.tags])).toEqual([[3, ["Prüfung"]]]);
  });

  test("ignores a tag row of a deleted message", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-doomed-02", "message", { text: "Geheimer Plan" })),
      row(4, member, event("event-delete-02", "delete", { target: "event-doomed-02" })),
    ];
    expect(search(rows, "prüfung", [tagRow("event-doomed-02", "Prüfung")])).toEqual([]);
  });

  test("ignores a tag row of an outsider message", () => {
    const rows = [...joined, row(3, outsider, event("event-outsider2", "message", { text: "Von außen" }))];
    expect(search(rows, "prüfung", [tagRow("event-outsider2", "Prüfung")])).toEqual([]);
  });

  test("ignores a local tag row of a chat that became strict", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0008", "message", { text: "Ohne Stichwort" })),
    ];
    const local: MessageTagRow = {
      chatId: chat.id,
      target: "event-msg-0008",
      tagKey: "prüfung",
      display: "Prüfung",
      origin: "local",
      updatedAt: 0,
    };
    expect(search(rows, "prüfung", [local])).toEqual([]);
  });

  test("merges a text hit and a tag hit of the same message", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0007", "message", { text: "Prüfung morgen" })),
    ];
    const hits = search(rows, "prüfung", [tagRow("event-msg-0007", "Prüfung")]);
    expect(hits.map((hit) => [hit.message.id, hit.tags, hit.body])).toEqual([
      [3, ["Prüfung"], "Prüfung morgen"],
    ]);
  });

  test("matches a plain row of another client", () => {
    const rows = [...joined, row(3, member, "Plain Nachricht")];
    const hits = search(rows, "plain");
    expect(hits.map((hit) => [hit.message.id, hit.body])).toEqual([[3, "Plain Nachricht"]]);
  });

  test("does not match an outsider", () => {
    const rows = [...joined, row(3, outsider, event("event-outsider1", "message", { text: "Von außen" }))];
    expect(search(rows, "außen")).toEqual([]);
  });

  test("never produces a hit for a reaction row", () => {
    const rows = [
      ...joined,
      row(3, member, event("event-msg-0004", "message", { text: "Hallo" })),
      row(4, member, event("event-react-01", "reaction", {
        target: "event-msg-0004", emoji: "👍", active: true,
      })),
    ];
    const hits = search(rows, "👍");
    expect(hits).toEqual([]);
    expect(search(rows, "hallo").map((hit) => hit.message.id)).toEqual([3]);
  });

  test("returns no hits for an empty term", () => {
    const rows = [...joined, row(3, member, event("event-msg-0005", "message", { text: "Hallo" }))];
    expect(search(rows, "   ")).toEqual([]);
  });
});
