/** @jest-environment node */

import type { ChatRow } from "@/storage/types";
import { chatAccess } from "./chat-access";

const chat = (overrides: Partial<ChatRow> = {}): ChatRow => ({
  id: 1,
  name: "Chat",
  visibility: "private",
  directchat: false,
  role: "member",
  joined: true,
  ownerUserid: "owner",
  firstSeenAt: 1,
  missingSince: null,
  goneAt: null,
  strictUpgrade: null,
  syncedAt: 1,
  polledUpTo: 0,
  lastPolledAt: null,
  ...overrides,
});

describe("chatAccess", () => {
  it("returns active for a joined chat in the latest snapshot", () => {
    expect(chatAccess(chat())).toBe("active");
  });

  it("returns removed when the user is not joined or the chat is missing", () => {
    expect(chatAccess(chat({ joined: false }))).toBe("removed");
    expect(chatAccess(chat({ missingSince: 2 }))).toBe("removed");
  });

  it("returns deleted when goneAt is set, even if the chat is also removed", () => {
    expect(chatAccess(chat({ goneAt: 3 }))).toBe("deleted");
    expect(chatAccess(chat({ joined: false, goneAt: 3 }))).toBe("deleted");
  });
});
