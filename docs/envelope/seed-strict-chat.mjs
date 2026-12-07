#!/usr/bin/env node
// docs/envelope/seed-strict-chat.mjs
// Creates a strict (envelope) chat with sample events, or bulk-fills one for projection
// measurements. Node >= 20, no dependencies.
//
// Sample chat:
//   SEED_USER_A=... SEED_PASS_A=... SEED_USER_B=... SEED_PASS_B=... node seed-strict-chat.mjs
// Bulk (creates a strict chat when no chatId is given):
//   ... node seed-strict-chat.mjs bulk 1000
//   ... node seed-strict-chat.mjs bulk 1000 42
// Clean: same variables + `node seed-strict-chat.mjs delete <chatId>` (deletes as user A).
//
// Optional: SEED_BASE_URL (default: backup server), SEED_ACCESS_TOKEN (HS gate token),
//           SEED_RATE (requests per second, default 3, capped at 3), SEED_ALLOW_HS=1.
import { randomUUID } from "node:crypto";

const BACKUP_URL = "https://api.chat.throin.de";
const HS_URL = "https://www2.hs-esslingen.de/~chkohl/chat";
const MAX_RATE = 3;
const BASE = (process.env.SEED_BASE_URL ?? BACKUP_URL).replace(/\/+$/, "");
const ACCESS = process.env.SEED_ACCESS_TOKEN;
const A = { userid: process.env.SEED_USER_A, password: process.env.SEED_PASS_A };
const B = { userid: process.env.SEED_USER_B, password: process.env.SEED_PASS_B };
if (![A, B].every((x) => x.userid && x.password)) {
    console.error("Set SEED_USER_A, SEED_PASS_A, SEED_USER_B, SEED_PASS_B.");
    process.exit(1);
}

/** The HS server is the shared teaching server; seeding it needs an explicit opt-in. */
function isHsServer(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === "www2.hs-esslingen.de" || host.endsWith(".hs-esslingen.de");
    } catch {
        return false;
    }
}
if (isHsServer(BASE) && process.env.SEED_ALLOW_HS !== "1") {
    console.error(`Refusing to seed the HS server (${HS_URL}). Set SEED_ALLOW_HS=1 to override.`);
    process.exit(1);
}

const requestedRate = Number(process.env.SEED_RATE ?? MAX_RATE);
if (!Number.isFinite(requestedRate) || requestedRate <= 0) {
    console.error("SEED_RATE must be a positive number (default 3, max 3).");
    process.exit(1);
}
const RATE = Math.min(requestedRate, MAX_RATE);
if (requestedRate > MAX_RATE) {
    console.error(`SEED_RATE ${requestedRate} is above the cap; using ${MAX_RATE} requests per second.`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let last = 0;
async function pace() {
    const wait = last + 1000 / RATE - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
}

async function send(url, init = {}) {
    await pace();
    const res = await fetch(url, {
        ...init,
        headers: { ...(ACCESS ? { "X-Access-Token": ACCESS } : {}), ...init.headers },
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* HTML 403 from the gate or rate limit */ }
    if (!json) throw new Error(`HTTP ${res.status}: non-JSON answer (gate token missing or rate limited?)`);
    if (json.status === "error") throw new Error(`Server error ${json.code}: ${json.message}`);
    return json;
}

function get(token, request, params = {}) {
    const query = new URLSearchParams({ request });
    if (token) query.append("token", token);
    for (const [key, value] of Object.entries(params)) query.append(key, String(value));
    return send(`${BASE}/?${query}`);
}

const post = (token, chatid, text) =>
    send(`${BASE}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request: "postmessage", token, chatid, text }),
    });

const b64 = (value) => Buffer.from(value, "utf8").toString("base64url");
/** Canonical wire text: keys in the order id, type, payload; payload omitted when empty. */
function event(type, payload) {
    const id = randomUUID();
    const body = { id, type };
    if (payload && Object.keys(payload).length > 0) body.payload = payload;
    return { id, text: `cc1.${b64(JSON.stringify(body))}` };
}

const headerName = (kind, name) => `cc1.${b64(JSON.stringify({ kind, moderation: false, name }))}`;

const login = async (account) => {
    const result = await get(null, "login", account);
    return { token: result.token, hash: result.hash };
};

if (process.argv[2] === "delete") {
    const chatId = Number(process.argv[3]);
    if (!Number.isInteger(chatId)) throw new Error("Usage: delete <chatId>");
    const a = await login(A);
    await get(a.token, "deletechat", { chatid: chatId });
    console.log(`Deleted chat ${chatId}.`);
    process.exit(0);
}

/** Deterministic PRNG (mulberry32) so a rerun with the same row count builds the same mix. */
function createRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const EMOJIS = ["👍", "❤️", "😂", "🎉", "👀"];
const TAGS = ["Prüfung", "Hausaufgabe", "Frage", "Wichtig", "Off-topic"];

/**
 * Bulk mode: posts `rows` events with the mix the projection benchmark uses
 * (~70% message, 15% reaction, 8% tag, 5% edit, 2% delete). Edits and deletes only target
 * messages of the same author, because the projector rejects everything else.
 */
async function bulk(rowCount, existingChatId) {
    const a = await login(A);
    const b = await login(B);
    let chatId = existingChatId;
    if (chatId === undefined) {
        const name = headerName("group", `Seed Bulk ${rowCount}`);
        const created = await get(a.token, "createchat", { chatname: name, ispublic: false, directchat: false });
        chatId = created.chatid;
        const stored = (await get(a.token, "getchats")).chats.find((chat) => chat.chatid === chatId)?.chatname;
        if (stored !== name) throw new Error("The server changed the chat name: the header did not survive.");
        await get(a.token, "invite", { chatid: chatId, invitedhash: b.hash });
        await get(b.token, "joinchat", { chatid: chatId });
        await post(a.token, chatId, event("joined").text);
        await post(b.token, chatId, event("joined").text);
    } else {
        // Reactions and tags of a non-member are rejected by the projector, so the mix would be
        // wrong without a membership interval. Warn instead of silently measuring the wrong log.
        const chat = (await get(a.token, "getchats")).chats.find((entry) => entry.chatid === chatId);
        if (chat === undefined) throw new Error(`Chat ${chatId} is not visible to ${A.userid}.`);
        if (chat.joined !== true) {
            console.error(`Warning: ${A.userid} has not joined chat ${chatId}; reactions and tags will be rejected.`);
        }
    }

    const random = createRandom(rowCount);
    const authors = [a, b];
    // Own messages per author, so an edit or delete always targets a message of the same author.
    const ownMessages = [[], []];
    const counts = { message: 0, reaction: 0, tag: 0, edit: 0, delete: 0 };
    const startedAt = Date.now();

    for (let index = 0; index < rowCount; index += 1) {
        const authorIndex = random() < 0.5 ? 0 : 1;
        const author = authors[authorIndex];
        const roll = random();
        let text;
        if (roll < 0.7 || ownMessages[authorIndex].length === 0) {
            const own = ownMessages[authorIndex];
            const replyTo = own.length > 0 && random() < 0.2
                ? { eventId: own[Math.floor(random() * own.length)], quote: "Zitat" }
                : undefined;
            const message = event("message", replyTo === undefined
                ? { text: `Nachricht ${index + 1}` }
                : { text: `Nachricht ${index + 1}`, replyTo });
            own.push(message.id);
            text = message.text;
            counts.message += 1;
        } else if (roll < 0.85) {
            const own = ownMessages[authorIndex];
            const target = own[Math.floor(random() * own.length)];
            text = event("reaction", {
                target,
                emoji: EMOJIS[Math.floor(random() * EMOJIS.length)],
                active: true,
            }).text;
            counts.reaction += 1;
        } else if (roll < 0.93) {
            const own = ownMessages[authorIndex];
            const target = own[Math.floor(random() * own.length)];
            text = event("tag", {
                target,
                tag: TAGS[Math.floor(random() * TAGS.length)],
                active: true,
            }).text;
            counts.tag += 1;
        } else if (roll < 0.98) {
            const own = ownMessages[authorIndex];
            const target = own[Math.floor(random() * own.length)];
            text = event("edit", { target, text: `Nachricht (bearbeitet ${index + 1})` }).text;
            counts.edit += 1;
        } else {
            const own = ownMessages[authorIndex];
            const target = own[Math.floor(random() * own.length)];
            text = event("delete", { target }).text;
            counts.delete += 1;
        }
        await post(author.token, chatId, text);
        const posted = index + 1;
        if (posted % 100 === 0) {
            const seconds = (Date.now() - startedAt) / 1000;
            console.error(`  ${posted}/${rowCount} posted (${seconds.toFixed(0)} s)`);
        }
    }

    await get(a.token, "logout");
    await get(b.token, "logout");
    const seconds = (Date.now() - startedAt) / 1000;
    console.log(`\nDone. Chat ${chatId}: ${rowCount} rows in ${seconds.toFixed(0)} s.`);
    console.log(`Mix: ${JSON.stringify(counts)}`);
    console.log(`Delete later: node seed-strict-chat.mjs delete ${chatId}`);
}

if (process.argv[2] === "bulk") {
    const rowCount = Number(process.argv[3]);
    if (!Number.isInteger(rowCount) || rowCount <= 0) throw new Error("Usage: bulk <rows> [chatId]");
    const chatId = process.argv[4] === undefined ? undefined : Number(process.argv[4]);
    if (chatId !== undefined && !Number.isInteger(chatId)) throw new Error("Usage: bulk <rows> [chatId]");
    await bulk(rowCount, chatId);
    process.exit(0);
}

const a = await login(A);
const b = await login(B);

const name = headerName("group", "Seed Strict");
const created = await get(a.token, "createchat", { chatname: name, ispublic: false, directchat: false });
const chatId = created.chatid;
const stored = (await get(a.token, "getchats")).chats.find((chat) => chat.chatid === chatId)?.chatname;
if (stored !== name) throw new Error("The server changed the chat name: the header did not survive.");

await get(a.token, "invite", { chatid: chatId, invitedhash: b.hash });
await get(b.token, "joinchat", { chatid: chatId });

const step = async (token, e, label) => {
    await post(token, chatId, e.text);
    console.log(`  posted: ${label}`);
    return e;
};

await step(a.token, event("joined"), "A joined");
await step(b.token, event("joined"), "B joined");
const hello = await step(a.token, event("message", { text: "Hallo aus dem strikten Chat" }), "A message");
const answer = await step(b.token, event("message", {
    text: 'Antwort von B mit "Anführungszeichen" und <spitzen> Klammern',
    replyTo: { eventId: hello.id, quote: "Hallo aus dem strikten Chat" },
}), "B reply");
await step(b.token, event("reaction", { target: hello.id, emoji: "👍", active: true }), "B reacts 👍 to A");
await step(a.token, event("reaction", { target: answer.id, emoji: "❤️", active: true }), "A reacts ❤️ to B");
await step(a.token, event("tag", { target: hello.id, tag: "Prüfung", active: true }), "A tags A-message");
await step(b.token, event("tag", { target: hello.id, tag: "PRÜFUNG", active: true }), "B re-tags (latest spelling wins)");
await step(a.token, event("edit", { target: hello.id, text: "Hallo aus dem strikten Chat (bearbeitet)" }), "A edits own message");
const doomed = await step(b.token, event("message", { text: "Diese Nachricht wird gelöscht" }), "B message to delete");
await step(b.token, event("delete", { target: doomed.id }), "B deletes it");
await post(b.token, chatId, "Plain Nachricht von einem anderen Client");
console.log("  posted: plain row (other client)");
await post(a.token, chatId, "cc1.!!!kaputt");
console.log("  posted: undecodable cc1 row");
await post(a.token, chatId, "cc2.e30");
console.log("  posted: newer-version row");
await step(a.token, event("future.thing", { x: 1 }), "unknown type (hidden, counted)");
await step(a.token, event("chat.rename", { name: "Seed Strict (umbenannt)" }), "A renames the chat");

await get(a.token, "logout");
await get(b.token, "logout");
console.log(`\nDone. Strict chat id: ${chatId}. Open it as ${A.userid} or ${B.userid}.`);
console.log(`Delete later: node seed-strict-chat.mjs delete ${chatId}`);
