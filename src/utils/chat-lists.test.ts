/** @jest-environment node */

import { buildChatName } from "../envelope";
import type { ChatRow } from "../storage/types";
import {
  filterChatsByName,
  searchableChatName,
  selectBrowsableChats,
  selectInvitations,
  selectUserVisibleChats,
} from "./chat-lists";

function chat(patch: Partial<ChatRow> = {}): ChatRow {
  return {
    id: 1,
    name: "Test",
    visibility: "private",
    directchat: false,
    role: "member",
    joined: true,
    ownerUserid: "owner",
    firstSeenAt: 1,
    missingSince: null,
    goneAt: null,
    syncedAt: 1,
    polledUpTo: 0,
    lastPolledAt: null,
    ...patch,
  };
}

describe("chat list selectors", () => {
  const systemChat = chat({
    id: 9,
    name: buildChatName({
      kind: "system",
      moderation: false,
      purpose: "admin",
      name: "admin",
    }),
  });

  it("selects only open, unjoined invitations", () => {
    expect(selectInvitations([
      chat({ role: "invited", joined: false }),
      chat({ id: 2, role: "invited", joined: true }),
      chat({ id: 3, role: "invited", joined: false, missingSince: 10 }),
      chat({ id: 4, role: "member", joined: false }),
    ]).map((row) => row.id)).toEqual([1]);
  });

  it("excludes system chats from visible lists and name search", () => {
    const invite = chat({ id: 10, role: "invited", joined: false });
    const publicChat = chat({ id: 11, visibility: "public", joined: false });

    expect(selectUserVisibleChats([systemChat, invite]).map((row) => row.id)).toEqual([10]);
    expect(selectInvitations([systemChat, invite]).map((row) => row.id)).toEqual([10]);
    expect(selectBrowsableChats([
      systemChat,
      publicChat,
      chat({ ...systemChat, visibility: "public", joined: false }),
    ]).map((row) => row.id)).toEqual([11]);
    expect(filterChatsByName([systemChat], "")).toEqual([]);
    expect(filterChatsByName([systemChat], "admin")).toEqual([]);
  });

  it("excludes forums and forum posts from ordinary lists, invitations, browsing and search", () => {
    for (const kind of ["forum", "forum-post"] as const) {
      const forum = chat({
        name: buildChatName({ kind, moderation: false, name: "Forum" }),
        visibility: "public", joined: false, role: "invited",
      });
      expect(selectUserVisibleChats([forum])).toEqual([]);
      expect(selectInvitations([forum])).toEqual([]);
      expect(selectBrowsableChats([{ ...forum, role: "none" }])).toEqual([]);
      expect(filterChatsByName([forum], "forum")).toEqual([]);
    }
  });

  it("excludes joined, invited, direct, main and missing public chats", () => {
    expect(selectBrowsableChats([
      chat({ id: 1, name: "Public", visibility: "public", joined: false }),
      chat({ id: 2, name: "Joined", visibility: "public", joined: true }),
      chat({ id: 3, name: "Invited", visibility: "public", joined: false, role: "invited" }),
      chat({ id: 4, name: "Direct", visibility: "public", joined: false, directchat: true }),
      chat({ id: 0, name: "Main", visibility: "public", joined: false }),
      chat({ id: 5, name: "Missing", visibility: "public", joined: false, missingSince: 10 }),
    ]).map((row) => row.id)).toEqual([1]);
  });

  it("filters names case-insensitively by substring", () => {
    const chats = [chat({ id: 1, name: "Java Basics" }), chat({ id: 2, name: "C++" })];
    expect(filterChatsByName(chats, "  JAVA  ").map((row) => row.id)).toEqual([1]);
    expect(filterChatsByName(chats, "")).toEqual(chats);
  });

  it("matches a strict chat by its display name and never by its header", () => {
    const strict = chat({
      id: 7,
      name: buildChatName({ kind: "group", moderation: false, name: "Lerngruppe" }),
    });
    expect(searchableChatName(strict)).toBe("Lerngruppe");
    expect(filterChatsByName([strict], "lerngruppe").map((row) => row.id)).toEqual([7]);
    expect(filterChatsByName([strict], "cc1")).toEqual([]);
  });

  it("matches a foreign chat by its raw name", () => {
    const foreign = chat({ id: 8, name: "Lerngruppe" });
    expect(searchableChatName(foreign)).toBe("Lerngruppe");
    expect(filterChatsByName([foreign], "lerngruppe").map((row) => row.id)).toEqual([8]);
  });
});
