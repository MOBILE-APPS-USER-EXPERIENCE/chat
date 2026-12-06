/** @jest-environment node */

// Opt-in benchmark for the strict-chat projection. Skipped unless BENCH=1:
//   BENCH=1 npx jest src/envelope/projector.bench.test.ts
// It prints the row count and the milliseconds of projectChat only. These are Node numbers,
// not Hermes numbers: verify on a device before drawing conclusions (docs/envelope/projection-measurements.md).

import { encodeEvent } from "./codec";
import { buildChatName } from "./header";
import { projectChat } from "./projector";
import type { EnvelopeEvent, ProjectChatInput, ProjectionRow } from "./types";

const BENCH = process.env.BENCH === "1";
const SIZES = [1_000, 3_000, 5_000, 10_000];
const RUNS = 3;
const EMOJIS = ["👍", "❤️", "😂", "🎉", "👀"];
const TAGS = ["Prüfung", "Hausaufgabe", "Frage", "Wichtig", "Off-topic"];

/** Deterministic PRNG (mulberry32), so every run projects the same log. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a log with the mix the seed script posts: ~70% message (some with replyTo), 15%
 * reaction, 8% tag, 5% edit of an own earlier message, 2% delete of an own earlier message.
 * Edits and deletes only target own messages, because the projector rejects everything else.
 */
function buildRows(count: number): ProjectionRow[] {
  const random = createRandom(count);
  const authors = ["owner", "member"];
  const ownMessages: string[][] = [[], []];
  const rows: ProjectionRow[] = [];
  let serverId = 0;
  let eventId = 0;

  const nextId = (): string => {
    eventId += 1;
    return `evt-${String(eventId).padStart(8, "0")}`;
  };
  const push = (author: string, event: EnvelopeEvent): void => {
    serverId += 1;
    rows.push({ serverId, author, text: encodeEvent(event) });
  };

  for (let index = 0; index < count; index += 1) {
    const authorIndex = random() < 0.5 ? 0 : 1;
    const author = authors[authorIndex];
    const own = ownMessages[authorIndex];
    const roll = random();
    if (roll < 0.7 || own.length === 0) {
      const id = nextId();
      const replyTo = own.length > 0 && random() < 0.2
        ? { eventId: own[Math.floor(random() * own.length)], quote: "Zitat" }
        : undefined;
      own.push(id);
      push(author, {
        id,
        type: "message",
        payload: replyTo === undefined
          ? { text: `Nachricht ${index + 1}` }
          : { text: `Nachricht ${index + 1}`, replyTo },
      });
    } else if (roll < 0.85) {
      push(author, {
        id: nextId(),
        type: "reaction",
        payload: {
          target: own[Math.floor(random() * own.length)],
          emoji: EMOJIS[Math.floor(random() * EMOJIS.length)],
          active: true,
        },
      });
    } else if (roll < 0.93) {
      push(author, {
        id: nextId(),
        type: "tag",
        payload: {
          target: own[Math.floor(random() * own.length)],
          tag: TAGS[Math.floor(random() * TAGS.length)],
          active: true,
        },
      });
    } else if (roll < 0.98) {
      push(author, {
        id: nextId(),
        type: "edit",
        payload: { target: own[Math.floor(random() * own.length)], text: `Nachricht (bearbeitet ${index + 1})` },
      });
    } else {
      push(author, { id: nextId(), type: "delete", payload: { target: own[Math.floor(random() * own.length)] } });
    }
  }
  return rows;
}

function input(rows: ProjectionRow[]): ProjectChatInput {
  return {
    chat: {
      id: 17,
      name: buildChatName({ kind: "group", moderation: false, name: "Bench" }),
      ownerUserid: "owner",
      directchat: false,
      visibility: "private",
    },
    rows,
    participants: ["owner", "member"],
    selfUserid: "owner",
  };
}

const describeBench = BENCH ? describe : describe.skip;

describeBench("projectChat benchmark", () => {
  it.each(SIZES)("projects %i rows", (size) => {
    const projectionInput = input(buildRows(size));
    // Warm-up: the first call pays for JIT and lazy module work, not for the projection.
    projectChat(projectionInput);

    const samples: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const startedAt = performance.now();
      const result = projectChat(projectionInput);
      samples.push(performance.now() - startedAt);
      expect(result.header).not.toBeNull();
      expect(result.timeline.length).toBeGreaterThan(0);
    }
    samples.sort((left, right) => left - right);
    const median = samples[Math.floor(samples.length / 2)];
    console.log(`rows=${size} projectChat=${median.toFixed(1)}ms`);
  });
});
