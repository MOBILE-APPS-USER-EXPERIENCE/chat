import type { ChatRow } from "@/storage/types";
import { isActiveChatMember } from "./chat-membership";

function chat(overrides: Partial<ChatRow>): ChatRow {
  return {
    id: 42,
    name: "Test",
    visibility: "public",
    directchat: false,
    role: "none",
    joined: false,
    ownerUserid: "abcdit01",
    firstSeenAt: 0,
    missingSince: null,
    goneAt: null,
    syncedAt: 0,
    polledUpTo: 0,
    lastPolledAt: null,
    ...overrides,
  };
}

describe("isActiveChatMember", () => {
  test("recognizes owner, member and admin", () => {
    expect(isActiveChatMember(chat({ role: "owner", joined: true }))).toBe(true);
    expect(isActiveChatMember(chat({ role: "member", joined: true }))).toBe(true);
  });

  test("does not treat left or stale chats as membership", () => {
    expect(isActiveChatMember(chat({ role: "none", joined: false }))).toBe(false);
    expect(isActiveChatMember(chat({ role: "member", joined: false }))).toBe(false);
    expect(isActiveChatMember(chat({ role: "member", joined: true, missingSince: 1 }))).toBe(false);
    expect(isActiveChatMember(chat({ role: "member", joined: true, goneAt: 1 }))).toBe(false);
  });
});
