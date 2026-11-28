/** @jest-environment node */

import { buildChatName, normalizeTag, parseChatHeader, tagKey } from "./header";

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
