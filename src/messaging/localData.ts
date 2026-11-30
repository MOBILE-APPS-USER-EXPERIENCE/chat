import { isReference, normalizeTag, strictInfoOf, tagKey } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { AccountSettingKey, ChatSettingKey } from "../storage/settingsRegistry";
import type { MessageTagInput } from "../storage/types";

/** Maximum length of one tag, in UTF-16 units (envelope spec section 4). */
const MAX_TAG_LENGTH = 40;
/** Maximum number of active tags per target (envelope spec section 4). */
const MAX_TAGS = 20;
/** Maximum length of one emoji, in UTF-16 units (envelope spec section 4). */
const MAX_EMOJI_LENGTH = 16;

export type LocalDataDeps = {
  /** The storage of the active account, or null while none is open. */
  getStorage: () => AccountStorage | null;
  /** The lowercase userid of the signed-in user, or null while signed out. */
  getSelfUserid: () => string | null;
  /** Injected clock; this class never calls `Date.now()` itself. */
  now: () => number;
  events: {
    emitChatData(chatId: number): void;
    emitAccountSettings(): void;
  };
};

/**
 * Writes the client-side data of ADR-006 that the user owns: local tags, local reactions and
 * account settings. Everything it writes is `origin = 'local'` (device-only) and is never
 * presented as shared or enforced. No session or API imports: all dependencies are injected.
 */
export class LocalDataService {
  constructor(private readonly deps: LocalDataDeps) {}

  /**
   * Replaces the local tag set of one message. Tags are normalised, empty ones dropped and
   * duplicates removed by key (the first spelling wins). Throws for an invalid reference, a tag
   * longer than 40 units or more than 20 tags.
   */
  async setMessageTags(
    chatId: number,
    target: string,
    tags: readonly string[],
  ): Promise<void> {
    const storage = this.requireStorage();
    await this.requireWritableChat(storage, chatId);
    if (!isReference(target)) {
      throw new Error(`Invalid message reference: ${target}`);
    }

    const byKey = new Map<string, MessageTagInput>();
    for (const raw of tags) {
      const display = normalizeTag(raw);
      if (display.length === 0) continue;
      if (display.length > MAX_TAG_LENGTH) {
        throw new Error(
          `Tag is longer than ${MAX_TAG_LENGTH} characters: ${display}`,
        );
      }
      const key = tagKey(display);
      if (!byKey.has(key)) byKey.set(key, { tagKey: key, display });
    }
    if (byKey.size > MAX_TAGS) {
      throw new Error(`More than ${MAX_TAGS} tags for one message`);
    }

    await storage.messageTags.replaceForTarget(
      chatId,
      target,
      [...byKey.values()],
      "local",
      this.deps.now(),
    );
    this.deps.events.emitChatData(chatId);
  }

  /**
   * Flips the local reaction of the signed-in user for one message and returns the new state.
   * Throws when there is no storage, no self userid, or the emoji is not 1 to 16 units long.
   */
  async toggleReaction(
    chatId: number,
    target: string,
    emoji: string,
  ): Promise<boolean> {
    const storage = this.requireStorage();
    await this.requireWritableChat(storage, chatId);
    const userid = this.deps.getSelfUserid()?.toLowerCase() ?? null;
    if (userid === null) throw new Error("Not signed in");
    if (!isReference(target)) {
      throw new Error(`Invalid message reference: ${target}`);
    }
    if (emoji.length < 1 || emoji.length > MAX_EMOJI_LENGTH) {
      throw new Error(`Emoji must be 1 to ${MAX_EMOJI_LENGTH} characters`);
    }

    const existing = await storage.messageReactions.listByChat(chatId);
    const active = !existing.some(
      (row) =>
        row.target === target && row.userid === userid && row.emoji === emoji,
    );
    await storage.messageReactions.setReaction(
      chatId,
      target,
      userid,
      emoji,
      active,
      "local",
      this.deps.now(),
    );
    this.deps.events.emitChatData(chatId);
    return active;
  }

  /** Reads and parses an account setting. A corrupt value returns null instead of throwing. */
  async readAccountSetting(key: AccountSettingKey): Promise<unknown | null> {
    const storage = this.requireStorage();
    const row = await storage.accountSettings.get(key);
    if (row === null) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      // A corrupt value is treated as "no value"; the raw text stays in storage.
      return null;
    }
  }

  /** Serializes and stores an account setting, then notifies the account-settings listeners. */
  async writeAccountSetting(
    key: AccountSettingKey,
    value: unknown,
  ): Promise<void> {
    const storage = this.requireStorage();
    await storage.accountSettings.set(key, JSON.stringify(value), this.deps.now());
    this.deps.events.emitAccountSettings();
  }

  /** Reads and parses a chat setting. A corrupt value returns null instead of throwing. */
  async readChatSetting(chatId: number, key: ChatSettingKey): Promise<unknown | null> {
    const storage = this.requireStorage();
    const row = await storage.chatSettings.get(chatId, key);
    if (row === null) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      // A corrupt value is treated as "no value"; the raw text stays in storage.
      return null;
    }
  }

  /** Serializes and stores a chat setting, then notifies the chat-data listeners of that chat. */
  async writeChatSetting(
    chatId: number,
    key: ChatSettingKey,
    value: unknown,
  ): Promise<void> {
    const storage = this.requireStorage();
    await storage.chatSettings.set(chatId, key, JSON.stringify(value), this.deps.now());
    this.deps.events.emitChatData(chatId);
  }

  /** "Chat löschen" in this app: hides the chat on this device only (setting `hidden`, class C). */
  async hideChat(chatId: number): Promise<void> {
    await this.writeChatSetting(chatId, "hidden", { at: this.deps.now() });
  }

  private requireStorage(): AccountStorage {
    const storage = this.deps.getStorage();
    if (storage === null) throw new Error("No account storage available");
    return storage;
  }

  /**
   * Local tags and reactions are device-only and never shared, so they must not be written in a
   * strict chat: there the same action is an envelope event (ADR-007 section 3). An unknown chat
   * keeps the existing failure of the repository call.
   */
  private async requireWritableChat(
    storage: AccountStorage,
    chatId: number,
  ): Promise<void> {
    const chat = await storage.chats.get(chatId);
    if (chat !== null && strictInfoOf(chat) !== null) {
      throw new Error("Local writes are not allowed in a strict chat");
    }
  }
}
