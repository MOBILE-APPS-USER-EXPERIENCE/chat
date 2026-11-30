# Projection measurements (strict chats)

Numbers for the full-rebuild path of a strict chat: `storage.messages.listAll` →
`keepIfEqual(previous.rows, rows)` → `projectChat` in `useChatTimeline`. The goal is to decide
whether a debounced full rebuild is enough for large chats or whether the projection needs an
incremental or memo-first design.

Nothing here is a production guarantee. Fill the table on the target devices; do not copy the
Node numbers from the benchmark into the decision.

## How to measure

1. Seed a chat on the backup server (never the HS server without `SEED_ALLOW_HS=1`):

   ```bash
   SEED_USER_A=... SEED_PASS_A=... SEED_USER_B=... SEED_PASS_B=... \
     node docs/envelope/seed-strict-chat.mjs bulk 1000
   ```

   Expected duration is `rows / 3` seconds (the rate is capped at 3 requests per second):
   1k ≈ 6 min, 3k ≈ 17 min, 5k ≈ 28 min, 10k ≈ 56 min.

2. Apply the temporary timing patch to `src/hooks/use-chat-timeline.ts` (not committed), open the
   chat, and read the `__DEV__` console line. It logs counts and milliseconds only.

3. Repeat on web (Chrome) and on Android. Record the median of three opens per row count.

## Table

| Platform | Rows | listAll ms | keepIfEqual ms | projectChat ms | total ms | Main thread blocked? |
|---|---|---|---|---|---|---|
| Web (Chrome) | 1 000 | 3ms | 1.4ms | 18ms | 22ms | no |
| Web (Chrome) | 3 000 | | | | | |
| Web (Chrome) | 5 000 | | | | | |
| Web (Chrome) | 10 000 | | | | | |
| Android | 1 000 | 77ms | 4.4ms | 276ms | 358ms | no |
| Android | 3 000 | | | | | |
| Android | 5 000 | | | | | |
| Android | 10 000 | | | | | |

"Main thread blocked?" means the UI visibly stutters while the chat opens or a new row arrives.

## Node reference (not a decision input)

`BENCH=1 npx jest src/envelope/projector.bench.test.ts` prints `projectChat` only, median of three
runs after a warm-up. Node is not Hermes: treat these as a lower bound and verify on a device.

| Rows | projectChat ms (Node 22, desktop) |
|---|---|
| 1 000 | 55 |
| 3 000 | 147 |
| 5 000 | 257 |
| 10 000 | 482 |

## Decision rule

- `projectChat + listAll + keepIfEqual` below ~50 ms at 5 000 rows on web: a debounced full
  rebuild is enough.
- Above ~150 ms at 5 000 rows: incremental projection or memo-first rebuild.
- Between the two: decide per platform, and prefer the simpler full rebuild if Android stays
  under the threshold.
