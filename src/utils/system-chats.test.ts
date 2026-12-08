/** @jest-environment node */

import { buildChatName } from "../envelope";
import type { ChatSnapshot } from "../storage/types";
import { resolveSystemChats } from "./system-chats";

function snapshot(
  id: number,
  purpose: "admin" | "profiles",
  patch: Partial<ChatSnapshot> = {},
): ChatSnapshot {
  return {
    id,
    name: buildChatName({
      kind: "system",
      moderation: false,
      purpose,
      name: purpose,
    }),
    visibility: "private",
    directchat: false,
    role: "member",
    joined: true,
    ownerUserid: null,
    members: [],
    ...patch,
  };
}

describe("resolveSystemChats", () => {
  it("chooses the lowest ID for each purpose, independent of snapshot order", () => {
    const adminHigh = snapshot(8, "admin");
    const profiles = snapshot(5, "profiles");
    const adminLow = snapshot(2, "admin");

    expect(resolveSystemChats([adminHigh, profiles, adminLow])).toEqual({
      admin: adminLow,
      profiles,
    });
  });

  it("ignores invalid headers and non-system chats", () => {
    const invalidHeader = snapshot(1, "admin", { name: "cc1.bm90LWpzb24" });
    const wrongDirectchat = snapshot(2, "admin", { directchat: true });
    const nonSystemHeader = snapshot(3, "admin", {
      name: buildChatName({ kind: "group", moderation: false, name: "Ordinary chat" }),
    });
    const chatZero = snapshot(0, "admin");

    expect(
      resolveSystemChats([invalidHeader, wrongDirectchat, nonSystemHeader, chatZero]),
    ).toEqual({ admin: null, profiles: null });
  });
});
