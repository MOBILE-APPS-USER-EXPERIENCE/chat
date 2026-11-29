/** @jest-environment node */

import { decodeLegacyText } from "./legacyText";

describe("decodeLegacyText", () => {
  it("decodes the two HS entities", () => {
    expect(decodeLegacyText("He said &#34;hi&#34;")).toBe('He said "hi"');
    expect(decodeLegacyText("it&#39;s")).toBe("it's");
  });

  it("decodes all four supported entities", () => {
    expect(decodeLegacyText("&#34;")).toBe('"');
    expect(decodeLegacyText("&#39;")).toBe("'");
    expect(decodeLegacyText("&quot;")).toBe('"');
    expect(decodeLegacyText("&amp;")).toBe("&");
  });

  it("decodes in a single pass, so &amp;#34; becomes &#34; and not a quote", () => {
    expect(decodeLegacyText("&amp;#34;")).toBe("&#34;");
    expect(decodeLegacyText("&amp;amp;")).toBe("&amp;");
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
