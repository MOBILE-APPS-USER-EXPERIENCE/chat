/** @jest-environment node */

import { displayMessageText } from "./message-text";

describe("displayMessageText", () => {
  it("decodes the HS quote entities", () => {
    expect(displayMessageText({ text: "He said &#34;hi&#34;" })).toBe('He said "hi"');
    expect(displayMessageText({ text: "it&#39;s" })).toBe("it's");
  });

  it("returns an empty string for a missing text", () => {
    expect(displayMessageText({ text: null })).toBe("");
  });

  it("decodes the backup server entities", () => {
    expect(displayMessageText({ text: "&amp;#34; &quot;x&quot;" })).toBe("&#34; \"x\"");
  });
});
