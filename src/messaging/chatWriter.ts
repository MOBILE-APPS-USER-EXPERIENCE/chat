import { chatHeaderOf, isReference, normalizeTag, tagKey } from "../envelope";
import type { NewEnvelopeEvent } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { LocalDataService } from "./localData";

/** Maximum length of one quote, in UTF-16 units (envelope spec section 4). */
const MAX_QUOTE_LENGTH = 200;
/** Maximum length of one tag, in UTF-16 units (envelope spec section 4). */
const MAX_TAG_LENGTH = 40;
/** Maximum number of active tags per target (envelope spec section 4). */
const MAX_TAGS = 20;

export type ChatWriterDeps = {
  /** The storage of the active account, or null while none is open. */
  getStorage: () => AccountStorage | null;
  /** Sends plain text into a foreign chat (the existing outbox path). */
  sendPlain: (chatId: number, text: string) => Promise<void>;
  /** Enqueues one envelope event into a strict chat. */
  sendEvent: (chatId: number, event: NewEnvelopeEvent) => Promise<void>;
  /** The local (device-only) writes of ADR-006, used for foreign chats. */
  local: Pick<LocalDataService, "toggleReaction" | "setMessageTags">;
};

/** Tags to deactivate and to activate, both already normalised and deduped by key. */
export type TagDiff = {
  /** Tags to deactivate, spelled as they are currently stored. */
  removals: string[];
  /** Tags to activate, spelled as desired. */
  additions: string[];
};

/**
 * Collapses all whitespace runs into single spaces and clips the result to 200 UTF-16 units
 * without splitting a surrogate pair, so the quote stays one line and valid UTF-16.
 */
export function clipQuote(quote: string): string {
  const singleLine = quote.replace(/\s+/g, " ").trim();
  if (singleLine.length <= MAX_QUOTE_LENGTH) return singleLine;
  let end = MAX_QUOTE_LENGTH;
  const last = singleLine.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return singleLine.slice(0, end);
}

/** Normalises, drops empty tags and dedupes by key; the first spelling of a key wins. */
function normalizeTags(tags: readonly string[]): { key: string; display: string }[] {
  const byKey = new Map<string, string>();
  for (const raw of tags) {
    const display = normalizeTag(raw);
    if (display.length === 0) continue;
    const key = tagKey(display);
    if (!byKey.has(key)) byKey.set(key, display);
  }
  return [...byKey].map(([key, display]) => ({ key, display }));
}

/**
 * The tag events needed to turn `current` into `desired`, compared by key. A tag that only
 * changed its spelling is a single addition with the new spelling, because the key already
 * matches; only a tag whose key disappears is removed, with its current spelling. An unchanged
 * set yields two empty lists.
 */
export function diffTags(
  current: readonly string[],
  desired: readonly string[],
): TagDiff {
  const currentByKey = new Map(
    normalizeTags(current).map((tag) => [tag.key, tag.display]),
  );
  const desiredByKey = new Map(
    normalizeTags(desired).map((tag) => [tag.key, tag.display]),
  );
  const removals: string[] = [];
  const additions: string[] = [];
  for (const [key, display] of currentByKey) {
    if (!desiredByKey.has(key)) removals.push(display);
  }
  for (const [key, display] of desiredByKey) {
    if (currentByKey.get(key) !== display) additions.push(display);
  }
  return { removals, additions };
}

/**
 * Routes every write of one chat to the right path (ADR-007 section 3): a strict chat (one with
 * a name header) gets envelope events through the outbox, a foreign chat keeps the plain-text and
 * local-only paths. Strict chats are detected by the name header only. No clock, no session and
 * no API imports: everything is injected.
 */
export class ChatWriter {
  constructor(private readonly deps: ChatWriterDeps) {}

  /**
   * Sends a message. In a foreign chat the text goes out unchanged (the caller already formatted
   * any quote); in a strict chat it is trimmed and sent as a `message` event, with an optional
   * reply whose quote is clipped to one line of at most 200 units.
   */
  async sendMessage(
    chatId: number,
    text: string,
    replyTo?: { target: string; quote: string },
  ): Promise<void> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") {
      await this.deps.sendPlain(chatId, text);
      return;
    }
    const trimmed = text.trim();
    if (replyTo === undefined) {
      await this.deps.sendEvent(chatId, {
        type: "message",
        payload: { text: trimmed },
      });
      return;
    }
    if (!isReference(replyTo.target)) {
      throw new Error(`Invalid message reference: ${replyTo.target}`);
    }
    await this.deps.sendEvent(chatId, {
      type: "message",
      payload: {
        text: trimmed,
        replyTo: { eventId: replyTo.target, quote: clipQuote(replyTo.quote) },
      },
    });
  }

  /**
   * Flips the reaction of the signed-in user. A foreign chat keeps the local-only reaction; a
   * strict chat sends a `reaction` event with the opposite of `currentlyActive`.
   */
  async toggleReaction(
    chatId: number,
    target: string,
    emoji: string,
    currentlyActive: boolean,
  ): Promise<void> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") {
      await this.deps.local.toggleReaction(chatId, target, emoji);
      return;
    }
    await this.deps.sendEvent(chatId, {
      type: "reaction",
      payload: { target, emoji, active: !currentlyActive },
    });
  }

  /**
   * Replaces the tag set of one message. A foreign chat keeps the local-only tags; a strict chat
   * sends one `tag` event per change, removals first (with the current spelling), then additions
   * and spelling changes (with the new spelling). An unchanged set sends nothing.
   */
  async setTags(
    chatId: number,
    target: string,
    desired: readonly string[],
    current: readonly string[],
  ): Promise<void> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") {
      await this.deps.local.setMessageTags(chatId, target, desired);
      return;
    }
    const desiredTags = normalizeTags(desired);
    for (const tag of desiredTags) {
      if (tag.display.length > MAX_TAG_LENGTH) {
        throw new Error(
          `Tag is longer than ${MAX_TAG_LENGTH} characters: ${tag.display}`,
        );
      }
    }
    if (desiredTags.length > MAX_TAGS) {
      throw new Error(`More than ${MAX_TAGS} tags for one message`);
    }

    const diff = diffTags(current, desiredTags.map((tag) => tag.display));
    for (const tag of diff.removals) {
      await this.deps.sendEvent(chatId, {
        type: "tag",
        payload: { target, tag, active: false },
      });
    }
    for (const tag of diff.additions) {
      await this.deps.sendEvent(chatId, {
        type: "tag",
        payload: { target, tag, active: true },
      });
    }
  }

  /**
   * Reads the chat and decides which path a write takes. Throws for an unknown chat and for a
   * strict chat that cannot be written to (not joined, missing or gone).
   */
  private async mode(chatId: number): Promise<"foreign" | "strict"> {
    const storage = this.deps.getStorage();
    if (storage === null) throw new Error("No account storage available");
    const chat = await storage.chats.get(chatId);
    if (chat === null) throw new Error(`Unknown chat: ${chatId}`);
    if (chatHeaderOf(chat) === null) return "foreign";
    if (!chat.joined || chat.missingSince !== null || chat.goneAt !== null) {
      throw new Error("Chat is read-only");
    }
    return "strict";
  }
}
