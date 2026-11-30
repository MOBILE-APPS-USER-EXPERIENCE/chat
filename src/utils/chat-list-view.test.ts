/** @jest-environment node */
import { buildChatName } from "../envelope";
import type { ChatRow, ProfileRow, RawMessage } from "../storage/types";
import {
  chatActivityTime,
  chatListName,
  formatChatListTime,
  previewText,
  sortChatsByActivity,
  strictPreview,
} from "./chat-list-view";

const chat = (id: number, firstSeenAt: number): ChatRow => ({
  id,
  name: `Chat ${id}`,
  visibility: "private",
  directchat: false,
  role: "member",
  joined: true,
  ownerUserid: null,
  firstSeenAt,
  missingSince: null,
  goneAt: null,
  strictUpgrade: null,
  syncedAt: firstSeenAt,
  polledUpTo: 0,
  lastPolledAt: null,
});

const strictChat = (id: number, firstSeenAt: number): ChatRow => ({
  ...chat(id, firstSeenAt),
  name: buildChatName(`Chat ${id}`, { kind: "group", moderation: false }),
});

const message = (chatId: number, id: number, overrides: Partial<RawMessage> = {}): RawMessage => ({
  chatId,
  id,
  userid: "user1",
  userNick: "Alex",
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: 100,
  receivedAt: 200,
  important: false,
  text: "Hallo",
  photoId: null,
  fileId: null,
  position: null,
  ...overrides,
});

const profile = (userid: string, nickname: string | null, fullname: string | null = null): ProfileRow => ({
  userid,
  hash: `hash-${userid}`,
  nickname,
  fullname,
  fetchedAt: 0,
  missingSince: null,
});

describe("chat-list-view", () => {
  test("chatActivityTime and sortChatsByActivity named behavior", () => {
    const chats = [chat(1, 300), chat(2, 400), chat(3, 500)];
    const latest = {
      1: message(1, 8, { sentAt: 250, receivedAt: 999 }),
      2: message(2, 9, { sentAt: null, receivedAt: 600 }),
    };
    expect(chatActivityTime(chats[0], latest[1])).toBe(250);
    expect(chatActivityTime(chats[2], undefined)).toBe(500);
    expect(sortChatsByActivity(chats, latest).map((row) => row.id)).toEqual([2, 3, 1]);
  });

  test("sortChatsByActivity returns a copy and uses higher id for ties", () => {
    const chats = [chat(4, 100), chat(7, 100)];
    const sorted = sortChatsByActivity(chats, {});
    expect(sorted.map((row) => row.id)).toEqual([7, 4]);
    expect(sorted).not.toBe(chats);
  });

  test("previewText collapse whitespace and handles authors and attachments", () => {
    expect(previewText(message(1, 1, { text: "  Hallo\n  Welt  " }), "USER1", false)).toBe("Du: Hallo Welt");
    expect(previewText(message(1, 2, { userid: "user2", text: "Gruppe" }), "user1", false)).toBe("Alex: Gruppe");
    expect(previewText(message(1, 3, { userid: "user2", text: "Direkt" }), "user1", true)).toBe("Direkt");
    expect(previewText(message(1, 4, { userid: "user2", text: null, photoId: "p" }), "user1", false)).toBe("Alex: Foto");
    expect(previewText(message(1, 5, { text: "", fileId: "f", userid: "user1" }), "user1", true)).toBe("Du: Datei");
  });

  test("previewText decodes the HS quote entities", () => {
    expect(previewText(message(1, 6, { userid: "user2", text: "He said &#34;hi&#34;" }), "user1", true))
      .toBe('He said "hi"');
    expect(previewText(message(1, 7, { userid: "user2", text: "it&#39;s" }), "user1", true)).toBe("it's");
  });

  test("strictPreview prefixes own messages with Du", () => {
    expect(strictPreview({ author: "user1", text: "Hallo  Welt" }, "USER1", false, [])).toBe("Du: Hallo Welt");
  });

  test("strictPreview prefixes other authors in a group chat with their name", () => {
    const profiles: ProfileRow[] = [profile("user2", "Bea")];
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", false, profiles)).toBe("Bea: Hallo");
    expect(strictPreview({ author: "user3", text: "Hallo" }, "user1", false, profiles)).toBe("user3: Hallo");
  });

  test("strictPreview shows no prefix for other authors in a direct chat", () => {
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", true, [profile("user2", "Bea")]))
      .toBe("Hallo");
  });

  test("strictPreview falls back to Noch keine Nachrichten", () => {
    expect(strictPreview(null, "user1", false, [])).toBe("Noch keine Nachrichten");
    expect(strictPreview({ author: "user2", text: "   " }, "user1", false, [])).toBe("Noch keine Nachrichten");
  });

  test("strictPreview resolves the author name from the profile nickname or fullname", () => {
    const nickname: ProfileRow[] = [profile("user2", "Bea", "Beatrice Beispiel")];
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", false, nickname)).toBe("Bea: Hallo");
    const fullname: ProfileRow[] = [profile("user2", null, "Beatrice Beispiel")];
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", false, fullname))
      .toBe("Beatrice Beispiel: Hallo");
  });

  test("chatActivityTime and sortChatsByActivity prefer the strict preview time", () => {
    const chats = [strictChat(1, 300), chat(2, 400)];
    const latest = { 1: message(1, 8, { sentAt: 900, receivedAt: 900 }) };
    const strict = { 1: { text: "Hallo", author: "user1", time: 100 } };
    expect(chatActivityTime(chats[0], latest[1], strict[1])).toBe(100);
    expect(chatActivityTime(chats[0], latest[1], null)).toBe(300);
    expect(sortChatsByActivity(chats, latest, strict).map((row) => row.id)).toEqual([2, 1]);
  });

  test("sortChatsByActivity ignores the raw latest row of a strict chat", () => {
    const chats = [strictChat(1, 300), chat(2, 400)];
    // The newest raw row of chat 1 is a reaction at 900, but the projection has no visible message.
    const latest = { 1: message(1, 8, { sentAt: 900, receivedAt: 900 }) };
    expect(sortChatsByActivity(chats, latest, { 1: null }).map((row) => row.id)).toEqual([2, 1]);
  });

  test("a strict preview carries the projected display name", () => {
    const chats = [strictChat(1, 300)];
    const strict = { 1: { text: "Hallo", author: "user1", time: 100, displayName: "Neuer Name" } };
    expect(chatListName(true, strict[1], "Chat 1")).toBe("Neuer Name");
    expect(sortChatsByActivity(chats, {}, strict).map((row) => row.id)).toEqual([1]);
  });

  test("chatListName falls back to the stored name", () => {
    expect(chatListName(true, null, "Chat 1")).toBe("Chat 1");
    expect(chatListName(true, undefined, "Chat 1")).toBe("Chat 1");
    expect(chatListName(true, { text: "", author: "", time: 0, displayName: null }, "Chat 1"))
      .toBe("Chat 1");
    // A foreign chat never takes a projected name, even if one is passed by mistake.
    expect(chatListName(false, { text: "", author: "", time: 0, displayName: "Falsch" }, "Chat 2"))
      .toBe("Chat 2");
  });

  test("formatChatListTime named behavior", () => {
    const now = new Date(2026, 0, 7, 12, 0).getTime();
    expect(formatChatListTime(new Date(2026, 0, 7, 3, 4).getTime(), now)).toBe("03:04");
    expect(formatChatListTime(new Date(2026, 0, 6, 20, 0).getTime(), now)).toBe("Gestern");
    expect(formatChatListTime(new Date(2026, 0, 5, 20, 0).getTime(), now)).toBe("Mo");
    expect(formatChatListTime(new Date(2025, 11, 31, 20, 0).getTime(), now)).toBe("31.12.25");
  });
});
