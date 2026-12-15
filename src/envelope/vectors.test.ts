/** @jest-environment node */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeText, encodeEvent, parseChatHeader, validateEvent } from "./index";
import type { DecodedEnvelopeEvent } from "./types";

interface Vectors {
  events: { name: string; text: string; expect: unknown }[];
  invalid: { name: string; text: string; expect: unknown }[];
  headers: { name: string; text: string; expect: unknown }[];
}

const vectors = JSON.parse(
  readFileSync(join(process.cwd(), "docs", "envelope", "vectors.json"), "utf8"),
) as Vectors;

describe("message envelope golden vectors", () => {
  test.each(vectors.events)("$name decodes and canonically re-encodes", ({ text, expect: expected }) => {
    const result = decodeText(text);
    expect(result).toEqual(expected);
    if (result.ok) {
      expect(encodeEvent(result.event)).toBe(text);
    }
  });

  test.each(vectors.invalid)("$name returns its specified failure", ({ text, expect: expected }) => {
    expect(decodeText(text)).toEqual(expected);
  });

  test.each(vectors.headers)("$name parses as specified", ({ text, expect: expected }) => {
    expect(parseChatHeader(text)).toEqual(expected);
  });
});

test("canonical encoding omits an empty payload", () => {
  const event: DecodedEnvelopeEvent = { id: "12345678", type: "joined", payload: {} };
  expect(encodeEvent(event)).toBe("cc1.eyJpZCI6IjEyMzQ1Njc4IiwidHlwZSI6ImpvaW5lZCJ9");
});

test.each([
  ["vote up", true], ["vote down", true], ["vote legacy", true], ["vote domain-invalid value", false],
])("%s has the expected domain validity", (name, valid) => {
  const vector = vectors.events.find((entry) => entry.name === name);
  expect(vector).toBeDefined();
  const decoded = decodeText(vector!.text);
  if (!decoded.ok) throw new Error(`Vector ${name} did not decode`);
  expect(validateEvent(decoded.event).ok).toBe(valid);
});
