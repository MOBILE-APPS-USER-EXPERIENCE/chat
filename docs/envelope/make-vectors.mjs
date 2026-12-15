#!/usr/bin/env node
// Reference codec for envelope v1 + golden vectors. Node >= 20, no dependencies.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";

const MAX_TEXT = 48_000;
const MAX_DEPTH = 8;
const ID = /^[A-Za-z0-9-]{8,64}$/;
const TYPE = /^[a-z][a-z0-9.]{0,31}$/;
const KINDS = new Set(["group", "direct", "personal", "system", "study-room", "forum", "forum-post"]);
const PURPOSES = new Set(["admin", "profiles"]);
const HEADER = /^cc1\.([A-Za-z0-9_-]+)$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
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
    if (typeof value.id !== "string" || !ID.test(value.id)) return { ok: false, reason: "bad_id" };
    if (typeof value.type !== "string" || !TYPE.test(value.type)) return { ok: false, reason: "bad_type" };
    const payload = value.payload === undefined ? {} : value.payload;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload) || hasForbiddenKey(payload)) {
        return { ok: false, reason: "bad_payload" };
    }
    return { ok: true, event: { id: value.id, type: value.type, payload } };
}

const validName = (n) =>
    typeof n === "string" && n.length >= 2 && n.length <= 100 && n.trim().length >= 2 && !CONTROL.test(n);

/** The chat header: the whole server chat name is `cc1.<base64url JSON {kind, moderation, name}>`. */
export function parseHeader(text) {
    const match = HEADER.exec(text);
    if (!match) return null;
    const body = decodeBody(match[1]);
    if (!body.ok) return null;
    const header = body.value;
    if (typeof header !== "object" || header === null || Array.isArray(header)) return null;
    if (!KINDS.has(header.kind)) return null;
    if (header.kind === "system") {
      if (!PURPOSES.has(header.purpose) || Object.hasOwn(header, "name")) return null;
      return {
        kind: header.kind,
        moderation: header.moderation === true,
        name: header.purpose,
        purpose: header.purpose,
      };
    }
    if (!validName(header.name)) return null;
    return { kind: header.kind, moderation: header.moderation === true, name: header.name };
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
valid("read marker", { id: id(8), type: "read", payload: { target: id(1) } });
valid("tag", { id: id(5), type: "tag", payload: { target: id(1), tag: "Projekt A", active: true } });
valid("role grant", { id: id(10), type: "role.grant", payload: { userid: "abcdit01" } });
valid("role revoke", { id: id(11), type: "role.revoke", payload: { userid: "abcdit01" } });
valid("registry setting", { id: id(12), type: "registry.set", payload: { key: "support_url", value: "https://example.test" } });
valid("profile status", { id: id(13), type: "profile.set", payload: { key: "status", value: "Available" } });
valid("avatar removal", { id: id(14), type: "avatar", payload: { remove: true } });
valid("joined without payload", { id: id(6), type: "joined" });
valid("catalog image", { id: id(9), type: "gallery.add", payload: { name: "Library photo" } });
valid("profile image selection", { id: id(10), type: "profile.image", payload: { image: `hash:${id(9)}` } });
valid("reset profile image", { id: id(11), type: "profile.image", payload: { image: null } });
valid("group image without payload", { id: id(12), type: "chat.image" });
valid("attachment-only message", { id: id(13), type: "message",
    payload: { text: "", attachments: { photo: "Foto.png", file: "Notizen.pdf" } } });
valid("unknown fields are kept in the payload, the envelope ignores extras", { id: id(7), type: "future.type", payload: { anything: [1, 2, { deep: true }] } });
valid("QR lobby join", { id: id(15), type: "lobby.join", payload: { chat: 42, proof: "a".repeat(64) } });
// These payloads are codec-valid; their domain validity is specified by ADR-020 for #58/#59.
valid("forum post valid payload", { id: id(16), type: "forum.post", payload: { chat: 42, title: "Title", preview: "" } });
valid("forum post valid upper limits", { id: id(20), type: "forum.post", payload: { chat: 1, title: "x".repeat(100), preview: "x".repeat(300) } });
valid("forum post domain-invalid chat", { id: id(17), type: "forum.post", payload: { chat: 0, title: "Title", preview: "" } });
valid("forum post domain-invalid title", { id: id(21), type: "forum.post", payload: { chat: 1, title: "", preview: "" } });
valid("forum post domain-invalid preview", { id: id(22), type: "forum.post", payload: { chat: 1, title: "Title", preview: "x".repeat(301) } });
valid("vote down", { id: id(18), type: "vote", payload: { target: id(1), active: true, value: -1 } });
valid("vote up", { id: id(19), type: "vote", payload: { target: id(1), active: true, value: 1 } });
valid("vote legacy", { id: id(23), type: "vote", payload: { target: id(1), active: true } });
valid("vote domain-invalid value", { id: id(24), type: "vote", payload: { target: id(1), active: true, value: 0 } });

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

// Headers: the whole chat name.
const header = (object) => raw(JSON.stringify(object));
const hdr = (name, text, expect) => cases.headers.push({ name, text, expect });
const parsed = (kind, moderation, name) => ({ kind, moderation, name });

hdr("group header", header({ kind: "group", moderation: true, name: "Lerngruppe" }), parsed("group", true, "Lerngruppe"));
hdr("moderation defaults to false", header({ kind: "direct", name: "A – B" }), parsed("direct", false, "A – B"));
hdr("personal header", header({ kind: "personal", name: "Cloud-Sync" }), parsed("personal", false, "Cloud-Sync"));
hdr("admin system header", header({ kind: "system", purpose: "admin" }),
    { kind: "system", moderation: false, name: "admin", purpose: "admin" });
hdr("profiles system header", header({ kind: "system", purpose: "profiles" }),
    { kind: "system", moderation: false, name: "profiles", purpose: "profiles" });
hdr("study room header", header({ kind: "study-room", name: "Musterprüfung 3 · AlgoDat · Blatt 6" }),
    parsed("study-room", false, "Musterprüfung 3 · AlgoDat · Blatt 6"));
hdr("forum header", header({ kind: "forum", moderation: true, name: "Forum" }), parsed("forum", true, "Forum"));
hdr("forum moderation defaults to false", header({ kind: "forum", name: "Forum" }), parsed("forum", false, "Forum"));
hdr("forum post header", header({ kind: "forum-post", moderation: false, name: "Post" }), parsed("forum-post", false, "Post"));
hdr("forum post moderation defaults to false", header({ kind: "forum-post", name: "Post" }), parsed("forum-post", false, "Post"));
hdr("name may contain angle brackets, quotes and emoji", header({ kind: "group", name: "a<b> \"c\" 🎉" }),
    parsed("group", false, "a<b> \"c\" 🎉"));
hdr("name of 100 characters", header({ kind: "group", name: "a".repeat(100) }), parsed("group", false, "a".repeat(100)));
hdr("unknown fields are ignored", header({ kind: "group", name: "Name", future: [1] }), parsed("group", false, "Name"));
hdr("purpose is ignored on non-system headers", header({ kind: "group", name: "Name", purpose: "other" }), parsed("group", false, "Name"));
hdr("moderation is true only for the boolean true", header({ kind: "group", moderation: "yes", name: "Lerngruppe" }),
    parsed("group", false, "Lerngruppe"));
hdr("no header", "Mathe", null);
hdr("old bracket style is not a header", `[${header({ kind: "group", name: "Name" })}] Name`, null);
hdr("text after the header", `${header({ kind: "group", name: "Name" })} Name`, null);
hdr("unknown kind", header({ kind: "unknown", name: "Name" }), null);
hdr("system header without purpose", header({ kind: "system" }), null);
hdr("system header with name", header({ kind: "system", purpose: "admin", name: "Admin" }), null);
hdr("system header with invalid purpose", header({ kind: "system", purpose: "other" }), null);
hdr("newer header version", `cc2.${Buffer.from('{"kind":"group","name":"Name"}').toString("base64url")}`, null);
hdr("missing name", header({ kind: "group" }), null);
hdr("name is not a string", header({ kind: "group", name: 5 }), null);
hdr("name too short", header({ kind: "group", name: "A" }), null);
hdr("name of only spaces", header({ kind: "group", name: "   " }), null);
hdr("name of 101 characters", header({ kind: "group", name: "a".repeat(101) }), null);
hdr("name with a control character", header({ kind: "group", name: "a\nb" }), null);
hdr("broken base64", "cc1.e", null);
hdr("header JSON is an array", header([]), null);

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
