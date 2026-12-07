import type { AccountStorage } from "../storage/ports";
import type { AccountSettingKey, ChatSettingKey } from "../storage/settingsRegistry";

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
 * Writes the scalar device-local settings of ADR-006 (class B/C): account settings and chat
 * settings. Tags and reactions are not written here anymore: they are envelope events
 * (ADR-011). No session or API imports: all dependencies are injected.
 */
export class LocalDataService {
  constructor(private readonly deps: LocalDataDeps) { }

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
  async writeAccountSetting(key: AccountSettingKey, value: unknown): Promise<void> {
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
}
