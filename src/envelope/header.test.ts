/** @jest-environment node */

import { buildChatName, chatHeaderOf, normalizeTag, parseChatHeader, tagKey } from "./header";

describe("chat headers", () => {
  test("builds and parses a canonical header", () => {
    const name = buildChatName("Lerngruppe", { kind: "group", moderation: true });
    expect(parseChatHeader(name)).toEqual({
      display: "Lerngruppe",
      header: { kind: "group", moderation: true },
    });
  });

  test.each(["A", "x".repeat(101), "<name", "name>"])("rejects invalid display name %s", (display) => {
    expect(() => buildChatName(display, { kind: "group", moderation: false })).toThrow();
  });

  test("normalizes tag spelling and creates a locale-independent identity key", () => {
    expect(normalizeTag("  Cafe\u0301\t  Club ")).toBe("Café Club");
    expect(tagKey("  CAFÉ\t Club ")).toBe("café club");
  });
});

describe("chatHeaderOf", () => {
  test("returns the display name and header of a valid group chat", () => {
    const name = buildChatName("Lerngruppe", { kind: "group", moderation: false });
    expect(chatHeaderOf({ id: 7, name, directchat: false })).toEqual({
      display: "Lerngruppe",
      header: { kind: "group", moderation: false },
    });
  });

  test("chat 0 is never strict, even with a valid header", () => {
    const name = buildChatName("Lerngruppe", { kind: "group", moderation: false });
    expect(chatHeaderOf({ id: 0, name, directchat: false })).toBeNull();
  });

  test("a direct header requires the directchat flag", () => {
    const name = buildChatName("Jana", { kind: "direct", moderation: false });
    expect(chatHeaderOf({ id: 3, name, directchat: true })?.display).toBe("Jana");
    expect(chatHeaderOf({ id: 3, name, directchat: false })).toBeNull();
  });

  test("a non-direct header requires the directchat flag to be false", () => {
    const name = buildChatName("Lerngruppe", { kind: "group", moderation: false });
    expect(chatHeaderOf({ id: 3, name, directchat: true })).toBeNull();
  });

  test("a name without a header stays foreign", () => {
    expect(chatHeaderOf({ id: 3, name: "Lerngruppe", directchat: false })).toBeNull();
    expect(chatHeaderOf({ id: 3, name: "[cc1.!!!] Lerngruppe", directchat: false })).toBeNull();
  });
});
