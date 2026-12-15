/** @jest-environment node */

import { buildChatName } from "../envelope";
import type { ChatRow, ProfileRow } from "../storage/types";
import {
  canDeleteChat,
  canLeaveChat,
  deleteChatNeedsNetwork,
  chatKindLabel,
  groupChatMembers,
  initialsOf,
  isChatHidden,
  memberCountLabel,
  parseChatMark,
  showInChatList,
} from "./chat-permissions";

function profile(userid: string, nickname: string | null, fullname: string | null = null): ProfileRow {
  return { userid, hash: `h-${userid}`, nickname, fullname, fetchedAt: 1, missingSince: null };
}

function chat(patch: Partial<ChatRow>): ChatRow {
  return {
    id: 3,
    name: "Projekt",
    visibility: "private",
    directchat: false,
    role: "member",
    joined: true,
    ownerUserid: "abcdit01",
    firstSeenAt: 1,
    missingSince: null,
    syncedAt: 1,
    polledUpTo: 0,
    lastPolledAt: null,
    goneAt: null,
    ...patch,
  };
}

describe("canLeaveChat / canDeleteChat", () => {
  it("lets only active members leave", () => {
    expect(canLeaveChat(chat({ role: "member" }))).toBe(true);
    expect(canLeaveChat(chat({ role: "owner" }))).toBe(false);
    expect(canLeaveChat(chat({ id: 0, role: "member" }))).toBe(false);
    expect(canLeaveChat(chat({ joined: false }))).toBe(false);
    expect(canLeaveChat(chat({ missingSince: 5 }))).toBe(false);
    for (const role of ["invited", "admin", "none"] as const) {
      expect(canLeaveChat(chat({ role }))).toBe(false);
    }
  });

  it("allows deleting a chat except the main chat", () => {
    expect(canDeleteChat(chat({ role: "owner" }))).toBe(true);
    expect(canDeleteChat(chat({ role: "member", joined: false }))).toBe(true);
    expect(canDeleteChat(chat({ id: 0 }))).toBe(false);
  });

  it("requires a server check for owners and joined chats, even when marked missing or gone", () => {
    expect(deleteChatNeedsNetwork(chat({ missingSince: 5 }))).toBe(true);
    expect(deleteChatNeedsNetwork(chat({ role: "owner", goneAt: 5 }))).toBe(true);
    expect(deleteChatNeedsNetwork(chat({ role: "none", joined: false }))).toBe(false);
  });
});

describe("hidden chats", () => {
  it("reads only a valid stored value", () => {
    expect(parseChatMark({ at: 10 })).toEqual({ at: 10 });
    expect(parseChatMark({ at: "10" })).toBeNull();
    expect(parseChatMark(null)).toBeNull();
    expect(parseChatMark(5)).toBeNull();
  });

  it("hides a chat until something newer arrives", () => {
    expect(isChatHidden(null, 10)).toBe(false);
    expect(isChatHidden({ at: 10 }, 9)).toBe(true);
    expect(isChatHidden({ at: 10 }, 10)).toBe(true);
    expect(isChatHidden({ at: 10 }, 11)).toBe(false);
  });
});

describe("showInChatList", () => {
  const none = { left: null, hidden: null };

  it("shows joined chats and chats I left, but not other public chats", () => {
    expect(showInChatList(chat({ joined: true }), none, 1)).toBe(true);
    expect(showInChatList(chat({ joined: false }), none, 1)).toBe(false);
    expect(showInChatList(chat({ joined: false }), { left: { at: 5 }, hidden: null }, 1)).toBe(true);
  });

  it("keeps a left chat out once I delete it", () => {
    expect(showInChatList(chat({ joined: false }), { left: { at: 5 }, hidden: { at: 6 } }, 1)).toBe(false);
  });

  it("never shows system chats in the chat list", () => {
    const system = chat({
      name: buildChatName({
        kind: "system",
        moderation: false,
        purpose: "profiles",
        name: "profiles",
      }),
    });
    expect(showInChatList(system, none, 1)).toBe(false);
  });
});

describe("groupChatMembers", () => {
  const profiles = [
    profile("abcdit01", "Chris"),
    profile("efghit02", null, "Sam Example"),
    profile("zzzzit09", "Anna"),
    profile("mmmmit05", "Bea"),
  ];

  it("sorts me first, then the owner, then by name, and separates invited users", () => {
    const result = groupChatMembers([
      { userid: "zzzzit09", role: "member" },
      { userid: "abcdit01", role: "owner" },
      { userid: "efghit02", role: "member" },
      { userid: "MMMMIT05", role: "member" },
      { userid: "unknown01", role: "invited" },
    ], profiles, "mmmmit05");
    expect(result.joined.map((m) => m.name)).toEqual(["Bea", "Chris", "Anna", "Sam Example"]);
    expect(result.joined[0].isSelf).toBe(true);
    expect(result.joined[1].isOwner).toBe(true);
    expect(result.invited.map((m) => m.name)).toEqual(["unknown01"]);
  });

  it("puts me first even when I am the owner", () => {
    const result = groupChatMembers([
      { userid: "zzzzit09", role: "member" },
      { userid: "abcdit01", role: "owner" },
    ], profiles, "abcdit01");
    expect(result.joined.map((m) => [m.name, m.isSelf, m.isOwner])).toEqual([
      ["Chris", true, true],
      ["Anna", false, false],
    ]);
  });
});

describe("labels", () => {
  it("builds initials", () => {
    expect(initialsOf("Sam Example")).toBe("SE");
    expect(initialsOf("abcdit01")).toBe("A");
    expect(initialsOf("  ")).toBe("?");
  });

  it("names the chat kind and member count", () => {
    expect(chatKindLabel({ directchat: true, visibility: "private" })).toBe("Direktchat");
    expect(chatKindLabel({ directchat: false, visibility: "public" })).toBe("Öffentlich");
    expect(chatKindLabel({ directchat: false, visibility: "private" })).toBe("Privat");
    expect(memberCountLabel(1)).toBe("1 Mitglied");
    expect(memberCountLabel(4)).toBe("4 Mitglieder");
  });
});
