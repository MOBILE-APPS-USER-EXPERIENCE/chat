#!/usr/bin/env node
// docs/envelope/seed-strict-chat.mjs
// Creates a strict (envelope) chat with sample events. Node >= 20, no dependencies.
// Run:   SEED_USER_A=... SEED_PASS_A=... SEED_USER_B=... SEED_PASS_B=... node seed-strict-chat.mjs
// Clean: same variables + `node seed-strict-chat.mjs delete <chatId>` (deletes as user A).
// Optional: SEED_BASE_URL, SEED_ACCESS_TOKEN (HS gate token), SEED_RATE (requests per second, default 3).
import { randomUUID } from "node:crypto";

const BASE = (process.env.SEED_BASE_URL ?? "https://api.chat.throin.de").replace(/\/+$/, "");
const ACCESS = process.env.SEED_ACCESS_TOKEN;
const RATE = Number(process.env.SEED_RATE ?? 3);
const A = { userid: process.env.SEED_USER_A, password: process.env.SEED_PASS_A };
const B = { userid: process.env.SEED_USER_B, password: process.env.SEED_PASS_B };
if (![A, B].every((x) => x.userid && x.password)) {
    console.error("Set SEED_USER_A, SEED_PASS_A, SEED_USER_B, SEED_PASS_B.");
    process.exit(1);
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

const a = await login(A);
const b = await login(B);

const name = `[cc1.${b64(JSON.stringify({ kind: "group", moderation: false }))}] Seed Strict`;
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
