/** @jest-environment node */

import {
  buildForwardText,
  canForwardText,
  forwardDisplayText,
  isForwardedText,
  parseForwardText,
} from "./forward-text";

describe("forward format", () => {
  it("builds and parses a forward", () => {
    const text = buildForwardText("Anna", "  Treffen um 10  ");
    expect(text).toBe("[fwd:Anna] Treffen um 10");
    expect(parseForwardText(text)).toEqual({ author: "Anna", text: "Treffen um 10" });
  });

  it("keeps line breaks in the text", () => {
    expect(parseForwardText(buildForwardText("Anna", "a\nb"))?.text).toBe("a\nb");
  });

  it("never nests the prefix and keeps the original author", () => {
    const once = buildForwardText("Anna", "Hallo");
    const twice = buildForwardText("Ben", once);
    expect(twice).toBe("[fwd:Anna] Hallo");
  });

  it("cleans names that would break the prefix", () => {
    expect(buildForwardText("A]n\nna", "x")).toBe("[fwd:A n na] x");
    expect(buildForwardText("   ", "x")).toBe("[fwd:Unbekannt] x");
    expect(parseForwardText(buildForwardText("x".repeat(80), "y"))?.author).toHaveLength(60);
  });

  it("ignores other text", () => {
    expect(parseForwardText("Hallo")).toBeNull();
    expect(parseForwardText("[fwd:Anna]Hallo")).toBeNull();
    expect(parseForwardText("[fwd:Anna]    ")).toBeNull();
    expect(parseForwardText(" [fwd:Anna] x")).toBeNull();
    expect(parseForwardText(null)).toBeNull();
    expect(isForwardedText("[fwd:] x")).toBe(false);
  });

  it("shows the text without the prefix", () => {
    expect(forwardDisplayText("[fwd:Anna] Hallo")).toBe("Hallo");
    expect(forwardDisplayText("Hallo")).toBe("Hallo");
    expect(forwardDisplayText(null)).toBe("");
  });

  it("forwards only messages with text that are not deleted", () => {
    expect(canForwardText("Hallo")).toBe(true);
    expect(canForwardText("Hallo", true)).toBe(false);
    expect(canForwardText("   ")).toBe(false);
    expect(canForwardText(null)).toBe(false);
  });
});
