#!/usr/bin/env node
// docs/envelope/probe-hs-v2.mjs
// Second probe for the HS server. Node >= 20. Paced requests. Never prints tokens.
// Run: PROBE_BASE_URL=... PROBE_ACCESS_TOKEN=... PROBE_USER_A=... PROBE_PASS_A=... PROBE_USER_B=... PROBE_PASS_B=... node probe-hs-v2.mjs
// Optional: PROBE_RATE=3 (requests per second), PROBE_RATE_TEST=1 (deliberately triggers the limit, runs last).
import { writeFileSync } from "node:fs";

const BASE = (process.env.PROBE_BASE_URL ?? "https://www2.hs-esslingen.de/~chkohl/chat").replace(/\/+$/, "");
const ACCESS = process.env.PROBE_ACCESS_TOKEN;
const RATE = Number(process.env.PROBE_RATE ?? 3);
const RATE_TEST = process.env.PROBE_RATE_TEST === "1";
const ACCOUNTS = {
    a: { userid: process.env.PROBE_USER_A, password: process.env.PROBE_PASS_A },
    b: { userid: process.env.PROBE_USER_B, password: process.env.PROBE_PASS_B },
};
if (!ACCESS || Object.values(ACCOUNTS).some((x) => !x.userid || !x.password)) {
    console.error("Set PROBE_ACCESS_TOKEN, PROBE_USER_A/B and PROBE_PASS_A/B (optional: PROBE_BASE_URL, PROBE_RATE, PROBE_RATE_TEST=1).");
    process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const b64 = (value) => Buffer.from(value, "utf8").toString("base64url");
const isBlocked = (r) => r.http === 403 && r.json === null;

class Blocked extends Error { }

let lastSent = 0;
async function pace() {
    const wait = lastSent + 1000 / RATE - Date.now();
    if (wait > 0) await sleep(wait);
    lastSent = Date.now();
}

/** Unpaced request. */
async function send(url, init = {}) {
    try {
        const res = await fetch(url, {
            ...init,
            headers: { "X-Access-Token": ACCESS, ...init.headers },
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* HTML or empty body */ }
        return { http: res.status, json, head: json ? null : text.slice(0, 60) };
    } catch (error) {
        return { http: 0, json: null, error: error?.name ?? "Error" };
    }
}

function url(token, request, params = {}) {
    const query = new URLSearchParams({ request });
    if (token) query.append("token", token);
    for (const [key, value] of Object.entries(params)) query.append(key, String(value));
    return `${BASE}/?${query}`;
}

async function call(target, init) {
    await pace();
    const result = await send(target, init);
    if (isBlocked(result)) throw new Blocked();
    return result;
}
const get = (token, request, params) => call(url(token, request, params));
const post = (token, body) => call(`${BASE}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request: "postmessage", token, ...body }),
});
const rawGet = (token, request, params) => send(url(token, request, params));

function brief(r) {
    const out = { http: r.http };
    if (r.json) {
        out.code = r.json.code;
        out.message = r.json.message;
        if (Array.isArray(r.json.messages)) out.count = r.json.messages.length;
        if (Array.isArray(r.json.chats)) out.count = r.json.chats.length;
    }
    if (r.head) out.head = r.head;
    if (r.error) out.error = r.error;
    return out;
}

const report = { server: new URL(BASE).host, requestsPerSecond: RATE, startedAt: new Date().toISOString(), results: {} };
const created = [];
const tokens = {};
const hashes = {};

async function recover() {
    const started = Date.now();
    while (Date.now() - started < 180_000) {
        await sleep(3000);
        const r = await rawGet(null, "ping");
        if (r.http === 200) return Math.round((Date.now() - started) / 1000);
    }
    return null;
}

async function section(name, fn) {
    process.stderr.write(`# ${name}\n`);
    try {
        report.results[name] = await fn();
    } catch (error) {
        if (error instanceof Blocked) {
            report.results[name] = { blocked: true, recoveredAfterSeconds: await recover() };
        } else {
            report.results[name] = { crashed: error?.name ?? "Error" };
        }
    }
}

async function makeChat(token, name, isPublic = false) {
    const r = await get(token, "createchat", { chatname: name, ispublic: isPublic });
    const id = r.json?.chatid ?? null;
    if (id !== null) created.push(id);
    return { id, result: r };
}

async function view(token, ids) {
    const r = await get(token, "getchats");
    return (r.json?.chats ?? [])
        .filter((chat) => ids.includes(chat.chatid))
        .map((chat) => ({
            id: chat.chatid, role: chat.role, joined: chat.joined, name: chat.chatname.length > 40 ? `${chat.chatname.slice(0, 40)}...(${chat.chatname.length})` : chat.chatname,
            participants: chat.participants?.length ?? null, invited: chat.invited?.length ?? null,
        }));
}

/** Posts one text and reads back what the server stored, using the highest id seen so far. */
async function echo(token, chatid, text, since) {
    const posted = await post(token, { chatid, text });
    const read = await get(token, "getmessages", { chatid, fromid: since });
    const messages = read.json?.messages ?? [];
    const last = messages[messages.length - 1];
    return { posted: brief(posted), stored: last?.text, since: last ? Math.max(since, last.id) : since, count: messages.length };
}

for (const [key, account] of Object.entries(ACCOUNTS)) {
    const r = await rawGet(null, "login", { userid: account.userid, password: account.password });
    if (!r.json?.token) {
        console.error(`Login failed for ${key}: ${JSON.stringify(brief(r))}`);
        process.exit(1);
    }
    tokens[key] = r.json.token;
    hashes[key] = r.json.hash;
}

// ---- 1. deleted chats -------------------------------------------------------------------------
await section("deletedChats", async () => {
    const pub = await makeChat(tokens.a, "probe2-del-public", true);
    const priv = await makeChat(tokens.a, "probe2-del-private", false);
    if (pub.id === null || priv.id === null) return { error: "could not create chats" };
    await get(tokens.b, "joinchat", { chatid: pub.id });
    await get(tokens.a, "invite", { chatid: priv.id, invitedhash: hashes.b });
    await get(tokens.b, "joinchat", { chatid: priv.id });
    await post(tokens.a, { chatid: pub.id, text: "seed public" });
    await post(tokens.a, { chatid: priv.id, text: "seed private" });
    const ids = [pub.id, priv.id];
    const rows = [{ label: "B view before delete", chats: await view(tokens.b, ids) }];
    const step = async (label, run) => rows.push({ label, ...brief(await run()) });
    await step("A deletes public", () => get(tokens.a, "deletechat", { chatid: pub.id }));
    await step("A deletes private", () => get(tokens.a, "deletechat", { chatid: priv.id }));
    rows.push({ label: "B view after delete", chats: await view(tokens.b, ids) });
    rows.push({ label: "A view after delete", chats: await view(tokens.a, ids) });
    await step("B reads deleted public", () => get(tokens.b, "getmessages", { chatid: pub.id }));
    await step("B posts to deleted public", () => post(tokens.b, { chatid: pub.id, text: "ghost" }));
    await step("A posts to deleted private (was owner)", () => post(tokens.a, { chatid: priv.id, text: "ghost" }));
    await step("B reads deleted public again (did the ghost post appear?)", () => get(tokens.b, "getmessages", { chatid: pub.id }));
    await step("B leaves deleted public", () => get(tokens.b, "leavechat", { chatid: pub.id }));
    await step("B joins deleted public", () => get(tokens.b, "joinchat", { chatid: pub.id }));
    await step("A posts to never-existing chat 99999999", () => post(tokens.a, { chatid: 99999999, text: "never" }));
    await step("A reads never-existing chat 99999999", () => get(tokens.a, "getmessages", { chatid: 99999999 }));
    return rows;
});

// ---- 2. chat-name headers -----------------------------------------------------------------------
await section("chatHeaders", async () => {
    const header = b64(JSON.stringify({ v: 1, k: "group", mod: true }));
    const long = b64("x".repeat(300));
    const names = [
        `Lerngruppe ⟦cc1.${header}⟧`,
        `Lerngruppe [cc1.${header}]`,
        `Lerngruppe ~cc1.${header}~`,
        `Lerngruppe (cc1.${header})`,
        `Lerngruppe cc1.${header}`,
        `Lerngruppe ⟦cc1.${long}⟧`,
        `Lerngruppe ⟦cc1.-_-_A-_-⟧`,
    ];
    const rows = [];
    for (const name of names) {
        const { id, result } = await makeChat(tokens.a, name, true);
        if (id === null) {
            rows.push({ name: name.slice(0, 30), result: brief(result) });
            continue;
        }
        const own = (await view(tokens.a, [id]))[0];
        const rawChats = (await get(tokens.b, "getchats")).json?.chats ?? [];
        const seenByB = rawChats.find((chat) => chat.chatid === id)?.chatname;
        rows.push({
            name: name.length > 30 ? `${name.slice(0, 30)}...(${name.length})` : name,
            ownerSeesSame: own ? (rawChats.find((c) => c.chatid === id)?.chatname === name) : null,
            otherUserSeesSame: seenByB === name,
            storedLength: seenByB?.length ?? null,
        });
    }
    return rows;
});

// ---- 3. base64url payloads -------------------------------------------------------------------------
await section("base64Text", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe2-b64");
    if (chatid === null) return { error: "could not create chat" };
    let since = 0;
    const rows = [];
    for (const size of [200, 2000, 30_000, 100_000]) {
        const json = JSON.stringify({ id: "0b6e1c0e", t: "msg", x: { text: `äöü 🎉 "q" <b> ${"é-_".repeat(Math.ceil(size / 6))}`.slice(0, size) } });
        const text = `cc1.${b64(json)}`;
        const step = await echo(tokens.a, chatid, text, since);
        since = step.since;
        rows.push({ payloadChars: text.length, same: step.stored === text, post: step.posted.http });
    }
    const dup = `cc1.${b64('{"id":"dup"}')}`;
    const first = await echo(tokens.a, chatid, dup, since);
    const second = await echo(tokens.a, chatid, dup, first.since);
    rows.push({ label: "two identical posts stored separately", secondId: second.since > first.since });
    return rows;
});

// ---- 4. participants ---------------------------------------------------------------------------------
await section("participants", async () => {
    const { id } = await makeChat(tokens.a, "probe2-participants", true);
    if (id === null) return { error: "could not create chat" };
    const rows = [{ label: "A view, fresh", chats: await view(tokens.a, [id]) }];
    await get(tokens.b, "joinchat", { chatid: id });
    rows.push({ label: "A view, B joined", chats: await view(tokens.a, [id]) });
    await get(tokens.b, "leavechat", { chatid: id });
    rows.push({ label: "A view, B left", chats: await view(tokens.a, [id]) });
    return rows;
});

// ---- cleanup ---------------------------------------------------------------------------------------------
await section("cleanup", async () => {
    const codes = [];
    for (const id of created) codes.push((await get(tokens.a, "deletechat", { chatid: id })).http);
    return { deleted: codes.filter((c) => c === 200).length, notDeleted: codes.filter((c) => c !== 200), attempted: codes.length };
});

// ---- rate limit (opt-in, last) -----------------------------------------------------------------------------
if (RATE_TEST) {
    await section("rateLimit", async () => {
        const steps = [];
        let sent = 0;
        let block = null;
        const startedAt = Date.now();
        for (const rate of [4, 6, 8, 12, 20, 40]) {
            const total = rate * 3;
            const t0 = Date.now();
            let ok = 0;
            for (let i = 0; i < total; i++) {
                const wait = t0 + (i * 1000) / rate - Date.now();
                if (wait > 0) await sleep(wait);
                sent++;
                if (isBlocked(await rawGet(null, "ping"))) {
                    block = { atRate: rate, requestIndexInStep: i, totalSent: sent, secondsSinceStart: Math.round((Date.now() - startedAt) / 100) / 10 };
                    break;
                }
                ok++;
            }
            steps.push({ rate, ok, planned: total });
            if (block) break;
        }
        if (!block) return { steps, note: "no block up to 40 requests per second" };
        const checks = {
            pingNow: brief(await rawGet(null, "ping")).http,
            tokenA_getchats: brief(await rawGet(tokens.a, "getchats")).http,
            tokenB_getchats: brief(await rawGet(tokens.b, "getchats")).http,
        };
        return {
            steps, block, checksWhileBlocked: checks,
            note: "All 403 means the limit is not tied to one token. IP versus access-token header cannot be told apart here.",
            recoveredAfterSeconds: await recover(),
        };
    });
}

await rawGet(tokens.a, "logout");
await rawGet(tokens.b, "logout");

const file = `probe-report.v2.${report.server.replace(/[^a-z0-9.-]/gi, "_")}.json`;
writeFileSync(file, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.error(`\nWritten to ${file}`);
