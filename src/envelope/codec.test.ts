/** @jest-environment node */

import { decodeBase64Url, encodeBase64Url } from "./base64url";
import { decodeText, encodeEvent, isValidUserid, validateEvent } from "./codec";
import { decodeUtf8, encodeUtf8 } from "./utf8";

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function randomString(next: () => number): string {
  const special = ["<", ">", "&", "\"", "'", "\\", "\n", "🎉", "𐐷", "é", "e\u0301"];
  const length = next() % 80;
  let result = "";
  for (let index = 0; index < length; index += 1) {
    if (next() % 3 === 0) {
      result += special[next() % special.length];
    } else {
      let codePoint = next() % 0x110000;
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) codePoint += 0x800;
      result += String.fromCodePoint(codePoint);
    }
  }
  return result;
}

describe("base64url and codec properties", () => {
  test("round-trips deterministic random byte arrays", () => {
    const next = random(0x5eed1234);
    expect(decodeBase64Url(encodeBase64Url(new Uint8Array()))).toEqual(new Uint8Array());
    for (let sample = 0; sample < 250; sample += 1) {
      const bytes = Uint8Array.from({ length: next() % 256 }, () => next() & 0xff);
      const encoded = encodeBase64Url(bytes);
      expect(decodeBase64Url(encoded)).toEqual(bytes);
    }
  });

  test("round-trips deterministic random Unicode strings", () => {
    const next = random(0xc0ffee);
    for (let sample = 0; sample < 150; sample += 1) {
      const text = randomString(next);
      const event = { id: `id-${String(sample).padStart(8, "0")}`, type: "message", payload: { text } };
      const decoded = decodeText(encodeEvent(event));
      expect(decoded).toEqual({ ok: true, event });
    }
  });

  test("mutation fuzzing always returns a decode result without throwing", () => {
    const next = random(0xdec0de);
    const canonical = encodeEvent({ id: "12345678", type: "message", payload: { text: "mutation seed" } });
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.+=";
    for (let sample = 0; sample < 500; sample += 1) {
      const index = next() % canonical.length;
      const replacement = alphabet[next() % alphabet.length];
      const mutated = canonical.slice(0, index) + replacement + canonical.slice(index + 1);
      expect(() => decodeText(mutated)).not.toThrow();
      expect(decodeText(mutated)).toHaveProperty("ok");
    }
  });

  test("rejects lone UTF-16 surrogates instead of replacing them", () => {
    expect(() => encodeUtf8("\ud800")).toThrow(RangeError);
    expect(() => encodeUtf8("\udfff")).toThrow(RangeError);
  });
});

describe("fatal UTF-8 decoding", () => {
  test.each([
    [[0xc0, 0x80]],
    [[0xc1, 0xbf]],
    [[0xe0, 0x80, 0x80]],
    [[0xed, 0xa0, 0x80]],
    [[0xf0, 0x80, 0x80, 0x80]],
    [[0xf4, 0x90, 0x80, 0x80]],
    [[0xf5, 0x80, 0x80, 0x80]],
    [[0xff]],
    [[0xe2, 0x82]],
  ])("rejects malformed bytes %j", (source) => {
    expect(decodeUtf8(Uint8Array.from(source))).toBeNull();
  });

  test("round-trips astral characters with the local UTF-8 implementation", () => {
    const text = "<>&\"'\\\n🎉 𐐷";
    expect(decodeUtf8(encodeUtf8(text))).toBe(text);
  });
});

describe("question and vote events (ADR-009)", () => {
  test("accept a reference and a boolean active flag", () => {
    for (const type of ["question", "vote"]) {
      const result = validateEvent({ id: "event-00000001", type, payload: { target: "event-00000003", active: true } });
      expect(result).toEqual({
        ok: true,
        known: true,
        event: { id: "event-00000001", type, payload: { target: "event-00000003", active: true } },
      });
    }
  });

  test("reject a missing target, a legacy m<n> target or a non-boolean active flag", () => {
    expect(validateEvent({ id: "event-00000001", type: "question", payload: { active: true } }).ok).toBe(false);
    expect(validateEvent({ id: "event-00000001", type: "question", payload: { target: "m3", active: true } }).ok)
      .toBe(false);
    expect(
      validateEvent({ id: "event-00000001", type: "vote", payload: { target: "event-00000003", active: "yes" } }).ok,
    ).toBe(false);
  });

  test("validates optional vote direction without changing legacy votes", () => {
    for (const value of [1, -1]) {
      expect(validateEvent({ id: "event-00000001", type: "vote", payload: {
        target: "event-00000003", active: true, value,
      } })).toMatchObject({ ok: true, event: { payload: { value } } });
    }
    for (const value of [0, 2, null, "1", false]) {
      expect(validateEvent({ id: "event-00000001", type: "vote", payload: {
        target: "event-00000003", active: true, value,
      } }).ok).toBe(false);
    }
  });
});

describe("administrator and profile events (ADR-014)", () => {
  test("validates lowercase HSE userids and role targets", () => {
    expect(validateEvent({
      id: "event-00000001",
      type: "role.grant",
      payload: { userid: "abcdit01" },
    })).toMatchObject({ ok: true, known: true, event: { payload: { userid: "abcdit01" } } });
    expect(isValidUserid("abcdit01")).toBe(true);
    expect(isValidUserid("ABCDIT01")).toBe(false);
    expect(isValidUserid("abcdit1")).toBe(false);
    expect(validateEvent({
      id: "event-00000001",
      type: "role.revoke",
      payload: { userid: "ABCDIT01" },
    }).ok).toBe(false);
  });

  test("validates serialized registry values and profile field limits", () => {
    expect(validateEvent({
      id: "event-00000001",
      type: "registry.set",
      payload: { key: "external.setting-v2", value: "x".repeat(1998) },
    }).ok).toBe(true);
    expect(validateEvent({
      id: "event-00000001",
      type: "registry.set",
      payload: { key: "support_url", value: "x".repeat(1999) },
    }).ok).toBe(false);
    expect(validateEvent({
      id: "event-00000001",
      type: "profile.set",
      payload: { key: "status", value: "x".repeat(80) },
    }).ok).toBe(true);
    expect(validateEvent({
      id: "event-00000001",
      type: "profile.set",
      payload: { key: "bio", value: "x".repeat(501) },
    }).ok).toBe(false);
  });

  test("avatar accepts only an optional boolean remove flag", () => {
    expect(validateEvent({ id: "event-00000001", type: "avatar", payload: {} }).ok).toBe(true);
    expect(validateEvent({
      id: "event-00000001",
      type: "avatar",
      payload: { remove: true },
    })).toMatchObject({ ok: true, known: true, event: { payload: { remove: true } } });
    expect(validateEvent({
      id: "event-00000001",
      type: "avatar",
      payload: { remove: "true" },
    }).ok).toBe(false);
  });
});

describe("read events", () => {
  test("accept a message reference and reject missing or malformed references", () => {
    expect(validateEvent({
      id: "event-00000001",
      type: "read",
      payload: { target: "event-00000002" },
    })).toMatchObject({
      ok: true,
      known: true,
      event: { type: "read", payload: { target: "event-00000002" } },
    });
    expect(validateEvent({ id: "event-00000001", type: "read", payload: {} }).ok).toBe(false);
    expect(validateEvent({
      id: "event-00000001",
      type: "read",
      payload: { target: "m2" },
    }).ok).toBe(false);
  });
});

describe("removed event types", () => {
  test("chat.upgrade is an unknown type now", () => {
    const result = validateEvent({ id: "event-00000001", type: "chat.upgrade", payload: { kind: "group" } });
    expect(result).toMatchObject({ ok: true, known: false });
  });
});
