/** @jest-environment node */

import { buildChatName, chatHeaderOf, normalizeTag, parseChatHeader, tagKey } from "./header";
import type { ChatHeader } from "./types";

const group: ChatHeader = { kind: "group", moderation: true, name: "Lerngruppe" };

describe("chat headers", () => {
  test("builds and parses a canonical header", () => {
    const name = buildChatName(group);
    expect(name.startsWith("cc1.")).toBe(true);
    expect(parseChatHeader(name)).toEqual(group);
  });

  test("allows angle brackets, quotes and unicode in the name", () => {
    const header: ChatHeader = { kind: "study-room", moderation: false, name: 'a<b> "c" 🎉' };
    expect(parseChatHeader(buildChatName(header))).toEqual(header);
  });

  test("system headers use their purpose as the display name and omit name on the wire", () => {
    const header: ChatHeader = { kind: "system", moderation: false, purpose: "admin", name: "admin" };
    const encoded = buildChatName(header);
    expect(parseChatHeader(encoded)).toEqual(header);
    expect(() => buildChatName({ kind: "system", moderation: false, name: "admin" })).toThrow();
  });

  test.each(["A", "x".repeat(101), "  ", " A", "a\nb", "a\u0000b"])("rejects invalid name %j", (name) => {
    expect(() => buildChatName({ kind: "group", moderation: false, name })).toThrow();
  });

  test("rejects an unknown kind when building", () => {
    expect(() =>
      buildChatName({ kind: "unknown" as unknown as ChatHeader["kind"], moderation: false, name: "Name" }),
    ).toThrow();
  });

  test("returns null for names that are not headers", () => {
    expect(parseChatHeader("Lerngruppe")).toBeNull();
    expect(parseChatHeader(`[${buildChatName(group)}] Lerngruppe`)).toBeNull();
    expect(parseChatHeader(`${buildChatName(group)} extra`)).toBeNull();
    expect(parseChatHeader("cc1.!!!")).toBeNull();
    expect(parseChatHeader("cc1.e")).toBeNull();
    expect(parseChatHeader(`cc2.${buildChatName(group).slice(4)}`)).toBeNull();
  });

  test("normalizes tag spelling and creates a locale-independent identity key", () => {
    expect(normalizeTag("  Cafe\u0301\t  Club ")).toBe("Café Club");
    expect(tagKey("  CAFÉ\t Club ")).toBe("café club");
  });
});

describe("chatHeaderOf", () => {
  test("returns the header of a valid group chat", () => {
    expect(chatHeaderOf({ id: 7, name: buildChatName(group), directchat: false })).toEqual(group);
  });

  test("chat 0 is never ours, even with a valid header", () => {
    expect(chatHeaderOf({ id: 0, name: buildChatName(group), directchat: false })).toBeNull();
  });

  test("a direct header requires the directchat flag", () => {
    const name = buildChatName({ kind: "direct", moderation: false, name: "Jana" });
    expect(chatHeaderOf({ id: 3, name, directchat: true })?.name).toBe("Jana");
    expect(chatHeaderOf({ id: 3, name, directchat: false })).toBeNull();
  });

  test("every other kind requires the directchat flag to be false", () => {
    for (const kind of ["group", "personal", "study-room", "forum", "forum-post"] as const) {
      const name = buildChatName({ kind, moderation: false, name: "Name" });
      expect(chatHeaderOf({ id: 3, name, directchat: false })?.kind).toBe(kind);
      expect(chatHeaderOf({ id: 3, name, directchat: true })).toBeNull();
    }
    const systemName = buildChatName({ kind: "system", moderation: false, purpose: "profiles", name: "profiles" });
    expect(chatHeaderOf({ id: 3, name: systemName, directchat: false })?.kind).toBe("system");
    expect(chatHeaderOf({ id: 3, name: systemName, directchat: true })).toBeNull();
  });

  test("a name without a header is not ours", () => {
    expect(chatHeaderOf({ id: 3, name: "Lerngruppe", directchat: false })).toBeNull();
    expect(chatHeaderOf({ id: 3, name: "cc1.!!!", directchat: false })).toBeNull();
  });
});
