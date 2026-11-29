/** @jest-environment node */

import { decodeLegacyText } from "./legacyText";

describe("decodeLegacyText", () => {
  it("decodes the two HS entities", () => {
    expect(decodeLegacyText("He said &#34;hi&#34;")).toBe('He said "hi"');
    expect(decodeLegacyText("it&#39;s")).toBe("it's");
  });

  it("decodes mixed text", () => {
    expect(decodeLegacyText("&#34;a&#34; and it&#39;s")).toBe('"a" and it\'s');
  });

  it("leaves text without entities unchanged", () => {
    expect(decodeLegacyText("Hallo Welt")).toBe("Hallo Welt");
  });

  it("returns an empty string unchanged", () => {
    expect(decodeLegacyText("")).toBe("");
  });
});
