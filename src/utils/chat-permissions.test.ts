/** @jest-environment node */

import type { ProfileRow } from "../storage/types";
import {
  canDeleteChat,
  canLeaveChat,
  chatDescription,
  chatKindLabel,
  groupChatMembers,
  initialsOf,
  memberCountLabel,
} from "./chat-permissions";

function profile(userid: string, nickname: string | null, fullname: string | null = null): ProfileRow {
  return { userid, hash: `h-${userid}`, nickname, fullname, fetchedAt: 1, missingSince: null };
}

describe("canLeaveChat / canDeleteChat", () => {
  it("lets members leave and owners delete", () => {
    expect(canLeaveChat({ id: 3, role: "member" })).toBe(true);
    expect(canDeleteChat({ id: 3, role: "member" })).toBe(false);
    expect(canLeaveChat({ id: 3, role: "owner" })).toBe(false);
    expect(canDeleteChat({ id: 3, role: "owner" })).toBe(true);
  });

  it("allows nothing in the main chat", () => {
    expect(canLeaveChat({ id: 0, role: "member" })).toBe(false);
    expect(canDeleteChat({ id: 0, role: "owner" })).toBe(false);
  });

  it("allows nothing for invited, admin or unrelated users", () => {
    for (const role of ["invited", "admin", "none"] as const) {
      expect(canLeaveChat({ id: 3, role })).toBe(false);
      expect(canDeleteChat({ id: 3, role })).toBe(false);
    }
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

  it("builds a description only for study rooms", () => {
    expect(chatDescription("[Lernraum] AlgoDat · Blatt 6")).toBe("Lernraum · AlgoDat · Stand: Blatt 6");
    expect(chatDescription("[Lernraum] Musterprüfung 3 · Mathe 2 · Kapitel 3"))
      .toBe("Musterprüfung 3 · Mathe 2 · Stand: Kapitel 3");
    expect(chatDescription("Projektgruppe")).toBeNull();
  });
});
