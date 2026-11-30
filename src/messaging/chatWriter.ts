import { isReference, normalizeTag, strictInfoOf, tagKey } from "../envelope";
import type { NewEnvelopeEvent } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { LocalDataService } from "./localData";

/** Maximum length of one quote, in UTF-16 units (envelope spec section 4). */
const MAX_QUOTE_LENGTH = 200;
/** Maximum length of one tag, in UTF-16 units (envelope spec section 4). */
const MAX_TAG_LENGTH = 40;
/** Maximum number of active tags per target (envelope spec section 4). */
const MAX_TAGS = 20;
/** Maximum length of one message text, in UTF-16 units (envelope spec section 4). */
const MAX_MESSAGE_LENGTH = 8000;
/** A legacy row reference (`m<serverId>`); such rows can never be edited or deleted. */
const LEGACY_REFERENCE = /^m\d+$/;

export type ChatWriterDeps = {
  /** The storage of the active account, or null while none is open. */
  getStorage: () => AccountStorage | null;
  /** Sends plain text into a foreign chat (the existing outbox path). */
  sendPlain: (chatId: number, text: string) => Promise<void>;
  /** Enqueues one envelope event into a strict chat. */
  sendEvent: (chatId: number, event: NewEnvelopeEvent) => Promise<void>;
  /** Edits one unsent outbox row in place; `strict` rebuilds the stored event. */
  updatePending: (
    chatId: number,
    clientMessageId: string,
    text: string,
    strict: boolean,
  ) => Promise<"updated" | "busy" | "gone">;
  /** The local (device-only) writes of ADR-006, used for foreign chats. */
  local: Pick<LocalDataService, "toggleReaction" | "setMessageTags">;
  /** True while a `chat.upgrade` of this chat is in flight (ADR-007 section 3). */
  isUpgrading: (chatId: number) => boolean;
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
 * Rejects a target that is not an event id. A legacy row (`m<n>`) and a plain row have no event
 * id, so they can never be edited or deleted (envelope spec section 4).
 */
function assertEventTarget(target: string): void {
  if (LEGACY_REFERENCE.test(target) || !isReference(target)) {
    throw new Error("Only messages with an event id can be changed");
  }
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

  /** ADR-009: marks or unmarks an own message as a question. Strict chats only. */
  async setQuestion(chatId: number, target: string, active: boolean): Promise<void> {
    if ((await this.mode(chatId)) === "foreign") throw new Error("Questions need a strict chat");
    await this.deps.sendEvent(chatId, { type: "question", payload: { target, active } });
  }

  /** ADR-009: sets or takes back the own vote for a question. Strict chats only. */
  async setVote(chatId: number, target: string, active: boolean): Promise<void> {
    if ((await this.mode(chatId)) === "foreign") throw new Error("Votes need a strict chat");
    await this.deps.sendEvent(chatId, { type: "vote", payload: { target, active } });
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
   * Edits a message that is already in the log. Strict chats only: a foreign chat has no shared
   * edit, so it throws. `target` must be an event id; a legacy row (`m<n>`) can never be edited.
   * Sends an `edit` event, which the projection applies to the target.
   */
  async editMessage(chatId: number, target: string, text: string): Promise<void> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") throw new Error("Editing is not available in this chat");
    assertEventTarget(target);
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new Error("Message text must not be empty");
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message text is longer than ${MAX_MESSAGE_LENGTH} characters`);
    }
    await this.deps.sendEvent(chatId, {
      type: "edit",
      payload: { target, text: trimmed },
    });
  }

  /** Deletes a message that is already in the log. Same guards as `editMessage`. */
  async deleteMessage(chatId: number, target: string): Promise<void> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") throw new Error("Deleting is not available in this chat");
    assertEventTarget(target);
    await this.deps.sendEvent(chatId, {
      type: "delete",
      payload: { target },
    });
  }

  /**
   * Edits a message that is still in the outbox. A foreign chat rewrites the plain row in place.
   * A strict chat rewrites the stored `message` event while it is untouched (`pending`, no
   * attempt yet); once it failed or was attempted, the row may already be on the server, so an
   * `edit` event targeting the row's event id is queued instead.
   */
  async editPendingMessage(
    chatId: number,
    clientMessageId: string,
    text: string,
  ): Promise<"updated" | "queued" | "busy" | "gone"> {
    const mode = await this.mode(chatId);
    if (mode === "foreign") {
      return this.deps.updatePending(chatId, clientMessageId, text, false);
    }
    const storage = this.deps.getStorage();
    if (storage === null) throw new Error("No account storage available");
    const rows = await storage.outbox.listByChat(chatId);
    const row = rows.find((entry) => entry.clientMessageId === clientMessageId);
    if (row === undefined) return "gone";
    if (row.status === "sending") return "busy";
    if (row.status === "pending" && row.attempts === 0) {
      return this.deps.updatePending(chatId, clientMessageId, text, true);
    }
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new Error("Message text must not be empty");
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message text is longer than ${MAX_MESSAGE_LENGTH} characters`);
    }
    await this.deps.sendEvent(chatId, {
      type: "edit",
      payload: { target: clientMessageId, text: trimmed },
    });
    return "queued";
  }

  /**
   * Reads the chat and decides which path a write takes. Throws for an unknown chat, for a chat
   * whose upgrade is in flight, and for a strict chat that cannot be written to (not joined,
   * missing or gone).
   */
  private async mode(chatId: number): Promise<"foreign" | "strict"> {
    const storage = this.deps.getStorage();
    if (storage === null) throw new Error("No account storage available");
    const chat = await storage.chats.get(chatId);
    if (chat === null) throw new Error(`Unknown chat: ${chatId}`);
    // A write during the upgrade would be routed by the old mode and would land on the wrong
    // side of the strict start, so every path refuses until the poll stored the upgrade.
    if (this.deps.isUpgrading(chatId)) throw new Error("Chat is upgrading");
    if (strictInfoOf(chat) === null) return "foreign";
    if (!chat.joined || chat.missingSince !== null || chat.goneAt !== null) {
      throw new Error("Chat is read-only");
    }
    return "strict";
  }
}
