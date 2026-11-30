/** @jest-environment node */

import { buildChatName, encodeEvent } from "../../envelope";
import type { ChatRow, RawMessage } from "../../storage/types";
import { normalizeSearchText } from "../../utils/search-text";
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

function search(rows: RawMessage[], query: string) {
  return searchStrictChat({
    chat,
    members,
    rows,
    selfUserid: owner,
    term: normalizeSearchText(query),
  });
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
    const hits = search(rows, "prüfung");
    expect(hits.map((hit) => [hit.message.id, hit.tags, hit.body])).toEqual([
      [3, ["Prüfung"], "Ohne Stichwort"],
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
