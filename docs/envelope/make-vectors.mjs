#!/usr/bin/env node
// docs/envelope/make-vectors.mjs
// Reference codec for envelope v1 + golden vectors. Node >= 20, no dependencies.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";

const MAX_TEXT = 48_000;
const MAX_DEPTH = 8;
const ID = /^[A-Za-z0-9-]{8,64}$/;
const RESERVED_ID = /^m\d+$/; // synthetic references to legacy rows
const TYPE = /^[a-z][a-z0-9.]{0,31}$/;
const KINDS = new Set(["group", "direct", "personal", "system"]);
const HEADER = /^\[cc1\.([A-Za-z0-9_-]+)\] ([\s\S]+)$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const raw = (json) => `cc1.${Buffer.from(json, "utf8").toString("base64url")}`;

/** Canonical encoder: schema key order id, type, payload. The payload is omitted when undefined. */
function encodeEvent(event) {
    const out = { id: event.id, type: event.type };
    if (event.payload !== undefined) out.payload = event.payload;
    return raw(JSON.stringify(out));
}

function decodeBody(body) {
    if (!/^[A-Za-z0-9_-]+$/.test(body) || body.length % 4 === 1) return { ok: false, reason: "bad_base64" };
    const bytes = Buffer.from(body, "base64url");
    if (bytes.toString("base64url") !== body) return { ok: false, reason: "bad_base64" }; // non-canonical trailing bits
    let text;
    try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        return { ok: false, reason: "bad_utf8" };
    }
    try {
        return { ok: true, value: JSON.parse(text) };
    } catch {
        return { ok: false, reason: "bad_json" };
    }
}

function hasForbiddenKey(value, depth = 0) {
    if (depth > MAX_DEPTH) return true;
    if (typeof value !== "object" || value === null) return false;
    for (const key of Object.keys(value)) {
        if (key === "__proto__") return true;
        if (hasForbiddenKey(value[key], depth + 1)) return true;
    }
    return false;
}

export function decode(text) {
    const version = /^cc(\d+)\./.exec(text);
    if (version && version[1] !== "1") return { ok: false, reason: "newer_version" };
    if (!text.startsWith("cc1.")) return { ok: false, reason: "not_cc1" };
    if (text.length > MAX_TEXT) return { ok: false, reason: "too_long" };
    const body = decodeBody(text.slice(4));
    if (!body.ok) return body;
    const value = body.value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, reason: "not_object" };
    if (typeof value.id !== "string" || !ID.test(value.id) || RESERVED_ID.test(value.id)) return { ok: false, reason: "bad_id" };
    if (typeof value.type !== "string" || !TYPE.test(value.type)) return { ok: false, reason: "bad_type" };
    const payload = value.payload === undefined ? {} : value.payload;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload) || hasForbiddenKey(payload)) {
        return { ok: false, reason: "bad_payload" };
    }
    return { ok: true, event: { id: value.id, type: value.type, payload } };
}

const validDisplay = (d) => d.length >= 2 && d.length <= 100 && !/[<>]/.test(d);

export function parseHeader(name) {
    const match = HEADER.exec(name);
    if (!match || !validDisplay(match[2])) return null;
    const body = decodeBody(match[1]);
    if (!body.ok) return null;
    const header = body.value;
    if (typeof header !== "object" || header === null || Array.isArray(header) || !KINDS.has(header.kind)) return null;
    return { display: match[2], header: { kind: header.kind, moderation: header.moderation === true } };
}

const id = (n) => `0b6e1c0e-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cases = { events: [], invalid: [], headers: [] };

function valid(name, event) {
    const text = encodeEvent(event);
    cases.events.push({
        name,
        text,
        expect: { ok: true, event: { id: event.id, type: event.type, payload: event.payload ?? {} } },
    });
}
valid("message ascii", { id: id(1), type: "message", payload: { text: "hello" } });
valid("message with characters servers mangle", {
    id: id(2), type: "message", payload: { text: "äöü 🎉 \"q\" 's' a<b & <i>x</i> &amp; \\ \n\t" },
});
valid("message reply", { id: id(3), type: "message", payload: { text: "ok", replyTo: { eventId: id(1), quote: "hello" } } });
valid("reaction", { id: id(4), type: "reaction", payload: { target: id(1), emoji: "👍", active: true } });
valid("tag with legacy reference", { id: id(5), type: "tag", payload: { target: "m42", tag: "Projekt A", active: true } });
valid("joined without payload", { id: id(6), type: "joined" });
valid("unknown fields are kept in the payload, the envelope ignores extras", { id: id(7), type: "future.type", payload: { anything: [1, 2, { deep: true }] } });

const bad = (name, text, reason) => cases.invalid.push({ name, text, expect: { ok: false, reason } });
bad("plain text", "hello", "not_cc1");
bad("newer version", "cc2.e30", "newer_version");
bad("two-digit version", "cc10.e30", "newer_version");
bad("empty body", "cc1.", "bad_base64");
bad("padding character", "cc1.e30=", "bad_base64");
bad("length mod 4 is 1", "cc1.e", "bad_base64");
bad("standard alphabet", "cc1.ab+/", "bad_base64");
bad("invalid utf-8", `cc1.${Buffer.from([0xff, 0xfe]).toString("base64url")}`, "bad_utf8");
bad("not json", raw("nope"), "bad_json");
bad("json array", raw("[]"), "not_object");
bad("json null", raw("null"), "not_object");
bad("id too short", raw(JSON.stringify({ id: "abc", type: "message", payload: {} })), "bad_id");
bad("reserved id", raw(JSON.stringify({ id: "m12345678", type: "message", payload: {} })), "bad_id");
bad("missing type", raw(JSON.stringify({ id: id(9) })), "bad_type");
bad("uppercase type", raw(JSON.stringify({ id: id(9), type: "Message" })), "bad_type");
bad("payload is an array", raw(JSON.stringify({ id: id(9), type: "message", payload: [] })), "bad_payload");
bad("__proto__ in payload", raw(`{"id":"${id(9)}","type":"message","payload":{"__proto__":{"x":1}}}`), "bad_payload");
bad("__proto__ nested", raw(`{"id":"${id(9)}","type":"message","payload":{"a":{"__proto__":1}}}`), "bad_payload");
bad("payload too deep", raw(JSON.stringify({ id: id(9), type: "message", payload: { a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } } })), "bad_payload");
bad("too long", `cc1.${"A".repeat(MAX_TEXT)}`, "too_long");

// Non-canonical trailing bits: change the last character without changing the decoded bytes.
let nonCanonical = null;
for (let n = 1; n <= 4 && !nonCanonical; n++) {
    const body = encodeEvent({ id: id(1), type: "message", payload: { text: "x".repeat(n) } }).slice(4);
    if (body.length % 4 !== 2 && body.length % 4 !== 3) continue;
    const alt = [...ALPHABET].find(
        (c) => c !== body.at(-1) && Buffer.from(body.slice(0, -1) + c, "base64url").equals(Buffer.from(body, "base64url")),
    );
    if (alt) nonCanonical = `cc1.${body.slice(0, -1)}${alt}`;
}
if (!nonCanonical) throw new Error("Could not construct the non-canonical trailing-bits vector");
bad("non-canonical trailing bits", nonCanonical, "bad_base64");

const header = (object) => raw(JSON.stringify(object));
const hdr = (name, text, expect) => cases.headers.push({ name, text, expect });
hdr("group header", `[${header({ kind: "group", moderation: true })}] Lerngruppe`, {
    display: "Lerngruppe", header: { kind: "group", moderation: true },
});
hdr("moderation defaults to false", `[${header({ kind: "direct" })}] A – B`, { display: "A – B", header: { kind: "direct", moderation: false } });
hdr("personal header", `[${header({ kind: "personal" })}] Cloud-Sync`, { display: "Cloud-Sync", header: { kind: "personal", moderation: false } });
hdr("no header", "Mathe", null);
hdr("old suffix style is not a header", `Lerngruppe [${header({ kind: "group" })}]`, null);
hdr("no space after the bracket", `[${header({ kind: "group" })}]Name`, null);
hdr("unknown kind", `[${header({ kind: "forum" })}] Name`, null);
hdr("newer header version", `[cc2.${Buffer.from('{"kind":"group"}').toString("base64url")}] Name`, null);
hdr("display name too short", `[${header({ kind: "group" })}] A`, null);
hdr("empty display name", `[${header({ kind: "group" })}] `, null);
hdr("broken base64", "[cc1.e] Name", null);
hdr("header JSON is an array", `[${header([])}] Name`, null);
hdr("display name of 100 characters", `[${header({ kind: "group" })}] ${"a".repeat(100)}`, {
    display: "a".repeat(100), header: { kind: "group", moderation: false },
});
hdr("display name of 101 characters", `[${header({ kind: "group" })}] ${"a".repeat(101)}`, null);
hdr("display name containing <", `[${header({ kind: "group" })}] a<b`, null);
hdr("display name containing >", `[${header({ kind: "group" })}] a>b`, null);
hdr("display name is validated untrimmed", `[${header({ kind: "group" })}]  A`, {
    display: " A", header: { kind: "group", moderation: false },
});
hdr("moderation is true only for the boolean true", `[${header({ kind: "group", moderation: "yes" })}] Lerngruppe`, {
    display: "Lerngruppe", header: { kind: "group", moderation: false },
});

// Self-check: every hand-written expectation must match the reference codec (order-independent).
for (const c of [...cases.events, ...cases.invalid]) {
    const got = decode(c.text);
    if (!isDeepStrictEqual(got, c.expect)) {
        throw new Error(`Vector "${c.name}": expected ${JSON.stringify(c.expect)}, reference gave ${JSON.stringify(got)}`);
    }
}
for (const c of cases.events) {
    const decoded = decode(c.text);
    if (decoded.ok && encodeEvent({ ...decoded.event, payload: decoded.event.payload }) !== c.text && !c.name.includes("without payload")) {
        throw new Error(`Vector "${c.name}" does not re-encode to itself`);
    }
}
for (const c of cases.headers) {
    if (!isDeepStrictEqual(parseHeader(c.text), c.expect)) throw new Error(`Header vector "${c.name}" differs`);
}

const file = "docs/envelope/vectors.json";
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ format: "cc1", ...cases }, null, 2));
console.log(`Wrote ${file}: ${cases.events.length} events, ${cases.invalid.length} invalid, ${cases.headers.length} headers`);
