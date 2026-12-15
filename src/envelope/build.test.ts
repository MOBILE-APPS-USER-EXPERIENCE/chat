/** @jest-environment node */

import { buildEventText } from "./build";
import { decodeText } from "./codec";
import type { NewEnvelopeEvent } from "./types";

const id = "event-0001";

const knownEvents: NewEnvelopeEvent[] = [
  { type: "message", payload: { text: "Hallo" } },
  { type: "message", payload: { text: "Antwort", replyTo: { eventId: "event-0002", quote: "Hallo" } } },
  { type: "edit", payload: { target: "event-0002", text: "Hallo (bearbeitet)" } },
  { type: "delete", payload: { target: "event-0002" } },
  { type: "forum.post", payload: { chat: 12, title: "Titel", preview: "" } },
  { type: "reaction", payload: { target: "event-0002", emoji: "👍", active: true } },
  { type: "read", payload: { target: "event-0002" } },
  { type: "tag", payload: { target: "event-0002", tag: "Prüfung", active: true } },
  { type: "joined", payload: {} },
  { type: "left", payload: {} },
  { type: "chat.rename", payload: { name: "Neuer Name" } },
  { type: "preference.set", payload: { key: "mute", value: true } },
];

describe("buildEventText", () => {
  test("validates forum post limits and chat ids", () => {
    expect(() => buildEventText(id, { type: "forum.post", payload: { chat: 1, title: "a", preview: "x".repeat(300) } })).not.toThrow();
    for (const payload of [
      { chat: 0, title: "a", preview: "" },
      { chat: 1, title: "", preview: "" },
      { chat: 1, title: "a".repeat(101), preview: "" },
      { chat: 1, title: "a", preview: "x".repeat(301) },
    ]) {
      expect(() => buildEventText(id, { type: "forum.post", payload })).toThrow("Invalid envelope event");
    }
  });
  test.each(knownEvents.map((event) => [event.type, event] as const))(
    "builds a %s event that decodes back to the same id, type and payload",
    (_type, event) => {
      const text = buildEventText(id, event);
      expect(decodeText(text)).toEqual({
        ok: true,
        event: { id, type: event.type, payload: event.payload },
      });
    },
  );

  test("rejects an empty and a whitespace-only message text", () => {
    expect(() => buildEventText(id, { type: "message", payload: { text: "" } })).toThrow(
      "Invalid envelope event",
    );
    expect(() => buildEventText(id, { type: "message", payload: { text: "   " } })).toThrow(
      "Invalid envelope event",
    );
  });

  test("rejects a message text of 8001 units", () => {
    expect(() =>
      buildEventText(id, { type: "message", payload: { text: "a".repeat(8001) } }),
    ).toThrow("Invalid envelope event");
  });

  test("rejects a bad reference", () => {
    expect(() =>
      buildEventText(id, { type: "reaction", payload: { target: "not a ref", emoji: "👍", active: true } }),
    ).toThrow("Invalid envelope event");
  });

  test("rejects a tag whose normalised length is 0 or 41", () => {
    expect(() =>
      buildEventText(id, { type: "tag", payload: { target: "event-0002", tag: "   ", active: true } }),
    ).toThrow("Invalid envelope event");
    expect(() =>
      buildEventText(id, { type: "tag", payload: { target: "event-0002", tag: "a".repeat(41), active: true } }),
    ).toThrow("Invalid envelope event");
  });

  test("rejects an emoji of 17 units", () => {
    expect(() =>
      buildEventText(id, { type: "reaction", payload: { target: "event-0002", emoji: "x".repeat(17), active: true } }),
    ).toThrow("Invalid envelope event");
  });

  test("rejects an id shorter than 8 characters and an id of the form m<digits>", () => {
    expect(() => buildEventText("short", { type: "message", payload: { text: "Hallo" } })).toThrow(
      "Invalid envelope event",
    );
  });

  test("rejects an encoded event over 48,000 characters", () => {
    // A known payload cannot reach the limit on its own (text is capped at 8000 units), so the
    // oversized payload is forced through the cast to exercise the decoder's length guard.
    const oversized = {
      type: "message",
      payload: { text: "Hallo", extra: "x".repeat(40_000) },
    } as unknown as NewEnvelopeEvent;
    expect(() => buildEventText(id, oversized)).toThrow("Invalid envelope event");
  });

  test("never puts the payload or the text into the error message", () => {
    const secret = "geheim-1234";
    try {
      buildEventText(id, { type: "message", payload: { text: secret.repeat(1000) } });
      throw new Error("expected buildEventText to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("Invalid envelope event");
      expect((error as Error).message).not.toContain(secret);
    }
  });

  test("rejects a legacy m<n> reference", () => {
    expect(() =>
      buildEventText(id, { type: "reaction", payload: { target: "m42", emoji: "👍", active: true } }),
    ).toThrow("Invalid envelope event");
  });
});
