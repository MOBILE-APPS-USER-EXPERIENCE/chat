import type { NewEnvelopeEvent, ReminderPayload } from "../envelope";
import { chatHeaderOf, isReference, normalizeTag, tagKey } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { DraftAttachments, OutgoingAttachments } from "./messageAttachments";
import { validateSystemSetting } from "../storage/settingsRegistry";

/** Maximum length of one quote, in UTF-16 units (envelope spec section 4). */
const MAX_QUOTE_LENGTH = 200;
/** Maximum length of one tag, in UTF-16 units (envelope spec section 4). */
const MAX_TAG_LENGTH = 40;
/** Maximum number of active tags per target (envelope spec section 4). */
const MAX_TAGS = 20;
/** Maximum length of one message text, in UTF-16 units (envelope spec section 4). */
const MAX_MESSAGE_LENGTH = 8000;

export type ChatWriterDeps = {
  /** The storage of the active account, or null while none is open. */
  getStorage: () => AccountStorage | null;
  /** Enqueues one envelope event into a chat. */
  sendEvent: (chatId: number, event: NewEnvelopeEvent, attachments?: OutgoingAttachments | string) => Promise<void>;
  /** Rewrites the stored message event of one unsent outbox row in place. */
  updatePending: (
    chatId: number,
    clientMessageId: string,
    text: string,
  ) => Promise<"updated" | "busy" | "gone">;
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

/** Rejects a target that is not an event id (envelope spec section 2). */
function assertEventTarget(target: string): void {
  if (!isReference(target)) {
    throw new Error("Only messages with an event id can be changed");
  }
}

function assertText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new Error("Message text must not be empty");
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    throw new Error(`Message text is longer than ${MAX_MESSAGE_LENGTH} characters`);
  }
  return trimmed;
}

/**
 * Every write of every chat is an envelope event through the outbox (ADR-011). The writer only
 * checks that the chat is one of ours and writable, validates the input and hands the event to
 * the outbox. No clock, no session and no API imports: everything is injected.
 */
export class ChatWriter {
  constructor(private readonly deps: ChatWriterDeps) { }

  async promoteAdmin(chatId: number, userid: string): Promise<void> {
    await this.requireSystemPurpose(chatId, "admin");
    await this.deps.sendEvent(chatId, {
      type: "role.grant",
      payload: { userid },
    });
  }

  async demoteAdmin(chatId: number, userid: string): Promise<void> {
    await this.requireSystemPurpose(chatId, "admin");
    await this.deps.sendEvent(chatId, {
      type: "role.revoke",
      payload: { userid },
    });
  }

  async setSystemSetting(
    chatId: number,
    key: string,
    value: unknown,
  ): Promise<void> {
    await this.requireSystemPurpose(chatId, "admin");
    if (!validateSystemSetting(key, value)) {
      throw new Error(`Invalid or unregistered setting: ${key}`);
    }
    await this.deps.sendEvent(chatId, {
      type: "registry.set",
      payload: { key, value },
    });
  }

  async setProfileMetadata(
    chatId: number,
    key: "status" | "bio",
    value: string,
  ): Promise<void> {
    await this.requireSystemPurpose(chatId, "profiles");
    await this.deps.sendEvent(chatId, {
      type: "profile.set",
      payload: { key, value },
    });
  }

  async setOwnAvatar(chatId: number, photoBase64: string): Promise<void> {
    await this.requireSystemPurpose(chatId, "profiles");
    await this.deps.sendEvent(
      chatId,
      { type: "avatar", payload: {} },
      photoBase64,
    );
  }

  async removeOwnAvatar(chatId: number): Promise<void> {
    await this.requireSystemPurpose(chatId, "profiles");
    await this.deps.sendEvent(chatId, {
      type: "avatar",
      payload: { remove: true },
    });
  }

  /**
   * Sends a trimmed `message` event, optionally a reply whose quote is clipped to one line of at
   * most 200 units.
   */
  async sendMessage(
    chatId: number,
    text: string,
    replyTo?: { target: string; quote: string },
    attachments?: DraftAttachments,
  ): Promise<void> {
    const storage = await this.requireWritable(chatId);
    if (this.deps.getStorage() !== storage) throw new Error("Die aktive Anmeldung hat sich geändert.");
    const trimmed = text.trim();
    const photo = attachments?.photo;
    const file = attachments?.file;
    if (replyTo !== undefined && !isReference(replyTo.target)) {
      throw new Error(`Invalid message reference: ${replyTo.target}`);
    }
    if (photo || file) {
      await this.deps.sendEvent(chatId, {
        type: "message",
        payload: {
          text: trimmed,
          ...(replyTo === undefined ? {} : { replyTo: { eventId: replyTo.target, quote: clipQuote(replyTo.quote) } }),
          attachments: { ...(photo ? { photo: photo.name } : {}), ...(file ? { file: file.name } : {}) },
        },
      }, { photo: photo?.uri, file: file?.uri });
      return;
    }
    if (replyTo === undefined) {
      await this.deps.sendEvent(chatId, { type: "message", payload: { text: trimmed } });
      return;
    }
    await this.deps.sendEvent(chatId, {
      type: "message",
      payload: {
        text: trimmed,
        replyTo: { eventId: replyTo.target, quote: clipQuote(replyTo.quote) },
      },
    });
  }

  /** Flips the reaction of the signed-in user: sends the opposite of `currentlyActive`. */
  async toggleReaction(
    chatId: number,
    target: string,
    emoji: string,
    currentlyActive: boolean,
  ): Promise<void> {
    await this.requireWritable(chatId);
    await this.deps.sendEvent(chatId, {
      type: "reaction",
      payload: { target, emoji, active: !currentlyActive },
    });
  }

  /** Records that the signed-in user has read through the target message. */
  async markRead(chatId: number, target: string): Promise<void> {
    await this.requireWritable(chatId);
    assertEventTarget(target);
    await this.deps.sendEvent(chatId, { type: "read", payload: { target } });
  }

  /** ADR-009: marks or unmarks an own message as a question. */
  async setQuestion(chatId: number, target: string, active: boolean): Promise<void> {
    await this.requireWritable(chatId);
    await this.deps.sendEvent(chatId, { type: "question", payload: { target, active } });
  }

  /** ADR-009: sets or takes back the own vote for a question. */
  async setVote(chatId: number, target: string, active: boolean, value?: 1 | -1): Promise<void> {
    await this.requireWritable(chatId);
    await this.deps.sendEvent(chatId, {
      type: "vote", payload: { target, active, ...(value === undefined ? {} : { value }) },
    });
  }

  /** ADR-013: creates or changes a reminder; `state: "deleted"` removes it for everybody. */
  async setReminder(chatId: number, reminder: ReminderPayload): Promise<void> {
    await this.requireWritable(chatId);
    const title = reminder.title.trim();
    const note = reminder.note?.trim() ?? "";
    if (title.length === 0 || title.length > 80) throw new Error("Invalid reminder title.");
    if (note.length > 300) throw new Error("Invalid reminder note.");
    await this.deps.sendEvent(chatId, {
      type: "reminder",
      payload: note.length > 0
        ? { rid: reminder.rid, title, due: reminder.due, note, state: reminder.state }
        : { rid: reminder.rid, title, due: reminder.due, state: reminder.state },
    });
  }

  /**
   * Replaces the tag set of one message with one `tag` event per change, removals first (with
   * the current spelling), then additions and spelling changes (with the new spelling). An
   * unchanged set sends nothing.
   */
  async setTags(
    chatId: number,
    target: string,
    desired: readonly string[],
    current: readonly string[],
  ): Promise<void> {
    await this.requireWritable(chatId);
    const desiredTags = normalizeTags(desired);
    for (const tag of desiredTags) {
      if (tag.display.length > MAX_TAG_LENGTH) {
        throw new Error(`Tag is longer than ${MAX_TAG_LENGTH} characters: ${tag.display}`);
      }
    }
    if (desiredTags.length > MAX_TAGS) {
      throw new Error(`More than ${MAX_TAGS} tags for one message`);
    }

    const diff = diffTags(current, desiredTags.map((tag) => tag.display));
    for (const tag of diff.removals) {
      await this.deps.sendEvent(chatId, { type: "tag", payload: { target, tag, active: false } });
    }
    for (const tag of diff.additions) {
      await this.deps.sendEvent(chatId, { type: "tag", payload: { target, tag, active: true } });
    }
  }

  /** Edits a message that is already in the log with an `edit` event. */
  async editMessage(chatId: number, target: string, text: string): Promise<void> {
    await this.requireWritable(chatId);
    assertEventTarget(target);
    await this.deps.sendEvent(chatId, {
      type: "edit",
      payload: { target, text: assertText(text) },
    });
  }

  /** Deletes a message that is already in the log with a `delete` event. */
  async deleteMessage(chatId: number, target: string): Promise<void> {
    await this.requireWritable(chatId);
    assertEventTarget(target);
    await this.deps.sendEvent(chatId, { type: "delete", payload: { target } });
  }

  async deletePost(forumId: number, target: string): Promise<void> {
    const storage = await this.requireWritable(forumId);
    const forum = await storage.chats.get(forumId);
    if (forum === null || chatHeaderOf(forum)?.kind !== "forum") throw new Error("Forum ist nicht verfügbar.");
    await this.deleteMessage(forumId, target);
  }

  /**
   * Edits a message that is still in the outbox (ADR-008). While the row is untouched
   * (`pending`, no attempt yet) its stored event is rewritten in place; once it failed or was
   * attempted, the row may already be on the server, so an `edit` event targeting the row's
   * event id is queued instead.
   */
  async editPendingMessage(
    chatId: number,
    clientMessageId: string,
    text: string,
  ): Promise<"updated" | "queued" | "busy" | "gone"> {
    const storage = await this.requireWritable(chatId);
    const rows = await storage.outbox.listByChat(chatId);
    const row = rows.find((entry) => entry.clientMessageId === clientMessageId);
    if (row === undefined) return "gone";
    if (row.status === "sending") return "busy";
    if (row.status === "pending" && row.attempts === 0) {
      return this.deps.updatePending(chatId, clientMessageId, text);
    }
    await this.deps.sendEvent(chatId, {
      type: "edit",
      payload: { target: clientMessageId, text: assertText(text) },
    });
    return "queued";
  }

  /**
   * Throws for an unknown chat, for a chat without a valid header, and for a chat that cannot be
   * written to (not joined, missing or gone).
   */
  private async requireWritable(chatId: number): Promise<AccountStorage> {
    const storage = this.deps.getStorage();
    if (storage === null) throw new Error("No account storage available");
    const chat = await storage.chats.get(chatId);
    if (chat === null || chatHeaderOf(chat) === null) {
      throw new Error(`Unknown chat: ${chatId}`);
    }
    if (!chat.joined || chat.missingSince !== null || chat.goneAt !== null) {
      throw new Error("Chat is read-only");
    }
    return storage;
  }

  private async requireSystemPurpose(
    chatId: number,
    purpose: "admin" | "profiles",
  ): Promise<AccountStorage> {
    const storage = await this.requireWritable(chatId);
    const chat = await storage.chats.get(chatId);
    if (chat === null || chatHeaderOf(chat)?.purpose !== purpose) {
      throw new Error(`Chat is not the ${purpose} system chat`);
    }
    return storage;
  }
}
