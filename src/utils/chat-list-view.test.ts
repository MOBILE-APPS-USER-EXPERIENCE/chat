/** @jest-environment node */
import type { ChatRow, ProfileRow } from "../storage/types";
import {
  chatActivityTime,
  chatListName,
  formatChatListTime,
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
  syncedAt: firstSeenAt,
  polledUpTo: 0,
  lastPolledAt: null,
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
  test("activity time is the preview time, else firstSeenAt", () => {
    expect(chatActivityTime(chat(1, 300), { text: "x", author: "a", time: 100, unreadCount: 0 })).toBe(100);
    expect(chatActivityTime(chat(1, 300), null)).toBe(300);
    expect(chatActivityTime(chat(1, 300))).toBe(300);
  });

  test("sorts by activity, ties by higher id, and returns a copy", () => {
    const chats = [chat(1, 300), chat(2, 400), chat(3, 500)];
    const previews = { 1: { text: "x", author: "a", time: 900, unreadCount: 0 }, 2: null };
    expect(sortChatsByActivity(chats, previews).map((row) => row.id)).toEqual([1, 3, 2]);
    const ties = [chat(4, 100), chat(7, 100)];
    const sorted = sortChatsByActivity(ties, {});
    expect(sorted.map((row) => row.id)).toEqual([7, 4]);
    expect(sorted).not.toBe(ties);
  });

  test("strictPreview prefixes own messages with Du and others with their name", () => {
    expect(strictPreview({ author: "user1", text: "Hallo  Welt" }, "USER1", false, [])).toBe("Du: Hallo Welt");
    const profiles = [profile("user2", "Bea")];
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", false, profiles)).toBe("Bea: Hallo");
    expect(strictPreview({ author: "user3", text: "Hallo" }, "user1", false, profiles)).toBe("user3: Hallo");
    expect(strictPreview({ author: "user2", text: "Hallo" }, "user1", true, profiles)).toBe("Hallo");
    expect(strictPreview({ author: "user2", text: undefined }, "user1", false, [])).toBe("Noch keine Nachrichten");
    expect(strictPreview(null, "user1", false, [])).toBe("Noch keine Nachrichten");
  });

  test("strictPreview hides the forward prefix", () => {
    expect(strictPreview({ author: "user2", text: "[fwd:Anna] Hallo" }, "user1", true, [])).toBe("Hallo");
  });

  test("chatListName prefers the projected name except in direct chats", () => {
    const preview = { text: "", author: "", time: 0, unreadCount: 0, displayName: "Neuer Name" };
    expect(chatListName(false, preview, "Chat 1")).toBe("Neuer Name");
    expect(chatListName(false, null, "Chat 1")).toBe("Chat 1");
    expect(chatListName(false, { ...preview, displayName: null }, "Chat 1")).toBe("Chat 1");
    expect(chatListName(true, preview, "Jana")).toBe("Jana");
  });

  test("formatChatListTime", () => {
    const now = new Date(2026, 0, 7, 12, 0).getTime();
    expect(formatChatListTime(new Date(2026, 0, 7, 3, 4).getTime(), now)).toBe("03:04");
    expect(formatChatListTime(new Date(2026, 0, 6, 20, 0).getTime(), now)).toBe("Gestern");
    expect(formatChatListTime(new Date(2026, 0, 5, 20, 0).getTime(), now)).toBe("Mo");
    expect(formatChatListTime(new Date(2025, 11, 31, 20, 0).getTime(), now)).toBe("31.12.25");
  });
});
