#!/usr/bin/env node
// docs/envelope/probe-server.mjs
// Probes server behaviour that the envelope design depends on. Node >= 20 (global fetch).
// Writes to the server under test, deletes its own chats afterwards. Never prints tokens.
import { writeFileSync } from "node:fs";

const BASE = (process.env.PROBE_BASE_URL ?? "https://api.chat.throin.de").replace(/\/+$/, "");
const ACCESS = process.env.PROBE_ACCESS_TOKEN;
const REQUESTS_PER_SECOND = Number(process.env.PROBE_REQUESTS_PER_SECOND ?? "5");
const REQUEST_INTERVAL_MS = Math.ceil(1000 / REQUESTS_PER_SECOND);
if (!Number.isFinite(REQUESTS_PER_SECOND) || REQUESTS_PER_SECOND <= 0 ||
    !Number.isFinite(REQUEST_INTERVAL_MS) || REQUEST_INTERVAL_MS > 2_147_483_647) {
    console.error("PROBE_REQUESTS_PER_SECOND must be positive and within the supported timer range (default: 5).");
    process.exit(1);
}
const ACCOUNTS = {
    a: { userid: process.env.PROBE_USER_A, password: process.env.PROBE_PASS_A },
    b: { userid: process.env.PROBE_USER_B, password: process.env.PROBE_PASS_B },
};
for (const account of Object.values(ACCOUNTS)) {
    if (!account.userid || !account.password) {
        console.error("Set PROBE_USER_A, PROBE_PASS_A, PROBE_USER_B, PROBE_PASS_B (optional: PROBE_BASE_URL, PROBE_ACCESS_TOKEN, PROBE_REQUESTS_PER_SECOND).");
        process.exit(1);
    }
}
const baseHeaders = ACCESS ? { "X-Access-Token": ACCESS } : {};

let requestQueue = Promise.resolve();
let nextRequestAt = 0;

async function waitForRequestSlot() {
    let release;
    const previous = requestQueue;
    requestQueue = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
        const delay = Math.max(0, nextRequestAt - Date.now());
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        nextRequestAt = Date.now() + REQUEST_INTERVAL_MS;
    } finally {
        release();
    }
}

async function send(url, init = {}) {
    try {
        await waitForRequestSlot();
        const res = await fetch(url, {
            ...init,
            headers: { ...baseHeaders, ...init.headers },
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        let json = null;
        try {
            json = JSON.parse(text);
        } catch {
            // HTML or empty body: kept as a short head below.
        }
        return { http: res.status, json, head: json ? null : text.slice(0, 80) };
    } catch (error) {
        return { http: 0, json: null, error: error?.name ?? "Error" };
    }
}

function get(token, request, params = {}) {
    const query = new URLSearchParams({ request });
    if (token) query.append("token", token);
    for (const [key, value] of Object.entries(params)) query.append(key, String(value));
    return send(`${BASE}/?${query}`);
}

function post(token, body) {
    return send(`${BASE}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request: "postmessage", token, ...body }),
    });
}

/** Short, token-free view of a result. */
function brief(result) {
    const out = { http: result.http };
    if (result.json) {
        out.code = result.json.code;
        out.message = result.json.message;
        if (Array.isArray(result.json.messages)) out.count = result.json.messages.length;
        if (Array.isArray(result.json.chats)) out.count = result.json.chats.length;
    }
    if (result.head) out.head = result.head;
    if (result.error) out.error = result.error;
    return out;
}

const report = {
    server: new URL(BASE).host,
    requestLimitPerSecond: REQUESTS_PER_SECOND,
    startedAt: new Date().toISOString(),
    results: {},
};
const created = [];
const tokens = {};
const hashes = {};

async function section(name, fn) {
    process.stderr.write(`# ${name}\n`);
    try {
        report.results[name] = await fn();
    } catch (error) {
        report.results[name] = { crashed: error?.name ?? "Error" };
    }
}

async function makeChat(token, name, isPublic = false, direct = false) {
    const result = await get(token, "createchat", { chatname: name, ispublic: isPublic, directchat: direct });
    const id = result.json?.chatid ?? null;
    if (id !== null) created.push(id);
    return { id, result };
}

async function chatsSeenBy(token) {
    const result = await get(token, "getchats");
    return (result.json?.chats ?? []).map((chat) => ({
        id: chat.chatid,
        role: chat.role,
        joined: chat.joined,
        visibility: chat.visibility,
        participants: chat.participants?.length ?? null,
    }));
}

/** Posts one text and returns what the server stored for it. `since` is the highest id seen. */
async function roundTrip(token, chatid, text, since) {
    const posted = await post(token, { chatid, text });
    const read = await get(token, "getmessages", { chatid, fromid: since });
    const messages = read.json?.messages ?? [];
    const message = messages[messages.length - 1];
    return {
        posted: brief(posted),
        message,
        since: message ? Math.max(since, message.id) : since,
    };
}

// ---- login --------------------------------------------------------------------------------

for (const [key, account] of Object.entries(ACCOUNTS)) {
    const result = await get(null, "login", { userid: account.userid, password: account.password });
    if (!result.json?.token) {
        console.error(`Login failed for account ${key}: ${JSON.stringify(brief(result))}`);
        process.exit(1);
    }
    tokens[key] = result.json.token;
    hashes[key] = result.json.hash;
}

// ---- 1. sanitisation ----------------------------------------------------------------------

const SAMPLES = [
    "plain", "", "   ", " lead and trail ",
    'say "hi"', "it's", "a&b", "a&amp;b", "&quot;", "&#39;", "&lt;b&gt;",
    "<b>bold</b>", "<script>alert(1)</script>", "a<b", "a>b", "1 < 2 > 0", "<", ">", "<<>>", "a < b and c > d",
    "line1\nline2", "tab\there", "back\\slash", "{\"a\":\"b\"}", "cc1:7b7d", "7b2274223a226d7367227d",
    "äöü ß", "🎉 emoji", "中文", "100% %41 +plus", "a;b", "[link](https://example.org)", "**bold** `code`",
    "a".repeat(300),
];

await section("sanitisation", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe-sanitise");
    if (chatid === null) return { error: "could not create chat" };
    let since = 0;
    const rows = [];
    let messageKeys = null;
    for (const sample of SAMPLES) {
        const step = await roundTrip(tokens.a, chatid, sample, since);
        since = step.since;
        if (step.message && !messageKeys) messageKeys = Object.keys(step.message);
        const stored = step.message ? ("text" in step.message ? step.message.text : "<no text key>") : "<no message>";
        rows.push({
            sent: sample.length > 40 ? `${sample.slice(0, 10)}...(${sample.length})` : sample,
            stored: sample.length > 40 ? `${String(stored).slice(0, 10)}...(${String(stored).length})` : stored,
            same: stored === sample,
            post: step.posted.http === 200 ? "ok" : step.posted,
        });
    }
    return { messageKeys, rows };
});

// ---- 2. maximum text length -----------------------------------------------------------------

await section("textLength", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe-length");
    if (chatid === null) return { error: "could not create chat" };
    let since = 0;
    const rows = [];
    for (const size of [100, 500, 1000, 2000, 4000, 8000, 16000, 32000, 65000, 130000, 260000, 1000000]) {
        const step = await roundTrip(tokens.a, chatid, "a".repeat(size), since);
        since = step.since;
        const storedLength = step.message?.text?.length ?? null;
        rows.push({ size, post: step.posted, storedLength });
        if (step.posted.http !== 200 || storedLength !== size) break;
    }
    return rows;
});

// ---- 3. chat names --------------------------------------------------------------------------

await section("chatNames", async () => {
    const names = [
        "a", "ab", "x".repeat(100), "x".repeat(500), "x".repeat(2000),
        "cc:admin:v1", "~campus.connect/admin", "a b  c", "ä🎉", "<b>x</b>", 'say "hi"', "it's", "a&b", "a\nb", " lead", "dup", "dup",
    ];
    const rows = [];
    for (const name of names) {
        const { id, result } = await makeChat(tokens.a, name);
        let stored = null;
        if (id !== null) {
            const seen = (await get(tokens.a, "getchats")).json?.chats?.find((chat) => chat.chatid === id);
            stored = seen?.chatname ?? "<not listed>";
        }
        const label = name.length > 30 ? `${name.slice(0, 10)}...(${name.length})` : name;
        rows.push({
            name: label,
            result: id === null ? brief(result) : "ok",
            storedLength: stored === null ? null : stored.length,
            stored: stored !== null && stored.length > 30 ? `${stored.slice(0, 10)}...` : stored,
            same: stored === name,
        });
    }
    return rows;
});

// ---- 4. membership, visibility, posting rights ------------------------------------------------

await section("membership", async () => {
    const priv = await makeChat(tokens.a, "probe-members-private", false);
    const pub = await makeChat(tokens.a, "probe-members-public", true);
    if (priv.id === null || pub.id === null) return { error: "could not create chats" };
    await post(tokens.a, { chatid: priv.id, text: "seed private" });
    await post(tokens.a, { chatid: pub.id, text: "seed public" });

    const steps = [];
    const step = async (label, run) => steps.push({ label, ...brief(await run()) });
    const b = tokens.b;

    steps.push({ label: "B getchats (not member)", chats: (await chatsSeenBy(b)).filter((c) => [priv.id, pub.id].includes(c.id)) });
    await step("B reads private (not member)", () => get(b, "getmessages", { chatid: priv.id }));
    await step("B reads public (not joined)", () => get(b, "getmessages", { chatid: pub.id }));
    await step("B posts to private (not member)", () => post(b, { chatid: priv.id, text: "b1" }));
    await step("B posts to public (not joined)", () => post(b, { chatid: pub.id, text: "b2" }));
    await step("A invites B to private", () => get(tokens.a, "invite", { chatid: priv.id, invitedhash: hashes.b }));
    steps.push({ label: "B getchats (invited)", chats: (await chatsSeenBy(b)).filter((c) => c.id === priv.id) });
    await step("B reads private (invited)", () => get(b, "getmessages", { chatid: priv.id }));
    await step("B posts to private (invited)", () => post(b, { chatid: priv.id, text: "b3" }));
    await step("B joins private (invited)", () => get(b, "joinchat", { chatid: priv.id }));
    await step("B posts to private (member)", () => post(b, { chatid: priv.id, text: "b4" }));
    await step("B joins public", () => get(b, "joinchat", { chatid: pub.id }));
    await step("B posts to public (member)", () => post(b, { chatid: pub.id, text: "b5" }));
    await step("B leaves public", () => get(b, "leavechat", { chatid: pub.id }));
    await step("B reads public (left)", () => get(b, "getmessages", { chatid: pub.id }));
    await step("B posts to public (left)", () => post(b, { chatid: pub.id, text: "b6" }));
    await step("B leaves private", () => get(b, "leavechat", { chatid: priv.id }));
    await step("B reads private (left)", () => get(b, "getmessages", { chatid: priv.id }));
    await step("B posts to main chat 0 (member by default)", () => post(b, { chatid: 0, text: "" }));
    return steps;
});

// ---- 5. concurrency and ordering --------------------------------------------------------------

await section("concurrentPosts", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe-concurrency", true);
    if (chatid === null) return { error: "could not create chat" };
    await get(tokens.b, "joinchat", { chatid });
    const rounds = [];
    for (let round = 0; round < 2; round++) {
        const before = (await get(tokens.a, "getmessages", { chatid })).json?.messages?.length ?? 0;
        const jobs = [];
        for (let i = 0; i < 15; i++) {
            jobs.push(post(tokens.a, { chatid, text: `a-${round}-${i}` }));
            jobs.push(post(tokens.b, { chatid, text: `b-${round}-${i}` }));
        }
        const results = await Promise.all(jobs);
        const all = (await get(tokens.a, "getmessages", { chatid })).json?.messages ?? [];
        const ids = all.map((message) => message.id);
        rounds.push({
            sent: results.length,
            accepted: results.filter((r) => r.http === 200).length,
            newMessages: all.length - before,
            idsUnique: new Set(ids).size === ids.length,
            idsAscending: ids.every((id, i) => i === 0 || id > ids[i - 1]),
            idsGapFree: ids.every((id, i) => id === i + 1),
            authors: [...new Set(all.map((m) => m.userid))],
        });
    }
    return rounds;
});

// ---- 6. server time zone -----------------------------------------------------------------------

await section("serverTime", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe-time");
    if (chatid === null) return { error: "could not create chat" };
    const before = Date.now();
    await post(tokens.a, { chatid, text: "time" });
    const after = Date.now();
    const message = (await get(tokens.a, "getmessages", { chatid })).json?.messages?.[0];
    const match = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})$/.exec(message?.time ?? "");
    if (!match) return { time: message?.time ?? null, note: "unexpected format" };
    const [, y, mo, d, h, mi, s] = match.map(Number);
    const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi, s);
    return {
        time: message.time,
        offsetHoursVsUtc: Math.round(((wallAsUtc - (before + after) / 2) / 3_600_000) * 10) / 10,
        note: "Positive means the server clock is ahead of UTC. Run again in summer and winter to detect DST.",
    };
});

// ---- 7. edge cases for getmessages / chat ids ---------------------------------------------------

await section("edgeCases", async () => {
    const { id: chatid } = await makeChat(tokens.a, "probe-edges");
    if (chatid === null) return { error: "could not create chat" };
    await post(tokens.a, { chatid, text: "e1" });
    const cases = [
        ["fromid huge", { chatid, fromid: 999999999999 }],
        ["fromid negative", { chatid, fromid: -1 }],
        ["fromid text", { chatid, fromid: "abc" }],
        ["chatid text", { chatid: "abc" }],
        ["chatid unknown", { chatid: 99999999 }],
    ];
    const rows = [];
    for (const [label, params] of cases) rows.push({ label, ...brief(await get(tokens.a, "getmessages", params)) });
    const priv = (await chatsSeenBy(tokens.b)).filter((c) => c.visibility === "private").length;
    rows.push({ label: "private chats B sees that A created", count: priv });
    return rows;
});

// ---- cleanup ---------------------------------------------------------------------------------------

await section("cleanup", async () => {
    const results = [];
    for (const id of created) results.push((await get(tokens.a, "deletechat", { chatid: id })).http);
    await get(tokens.a, "logout");
    await get(tokens.b, "logout");
    return { deleted: results.filter((http) => http === 200).length, attempted: results.length };
});

const file = `probe-report.${report.server.replace(/[^a-z0-9.-]/gi, "_")}.json`;
writeFileSync(file, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.error(`\nWritten to ${file}`);
