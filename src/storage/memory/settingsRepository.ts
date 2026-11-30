import type {
  AccountSettingsRepository,
  ChatSettingsRepository,
} from "../ports";
import type { AccountSettingKey, ChatSettingKey } from "../settingsRegistry";
import type { ChatSettingRow, SettingRow } from "../types";
import {
  MemoryDb,
  compareCodeUnits,
  copyChatSetting,
} from "./memoryStorage";

/** Memory implementation of `AccountSettingsRepository`. */
export class MemoryAccountSettingsRepository
  implements AccountSettingsRepository
{
  constructor(private readonly db: MemoryDb) {}

  async get(key: AccountSettingKey): Promise<SettingRow | null> {
    const row = this.db.accountSettings.get(key);
    return row ? { value: row.value, updatedAt: row.updatedAt } : null;
  }

  async set(key: AccountSettingKey, value: string, now: number): Promise<void> {
    this.db.accountSettings.set(key, { value, updatedAt: now });
  }

  async remove(key: AccountSettingKey): Promise<void> {
    this.db.accountSettings.delete(key);
  }
}

/** Memory implementation of `ChatSettingsRepository`. */
export class MemoryChatSettingsRepository implements ChatSettingsRepository {
  constructor(private readonly db: MemoryDb) {}

  async get(chatId: number, key: ChatSettingKey): Promise<SettingRow | null> {
    const row = this.db.chatSettings.get(chatId)?.get(key);
    return row ? { value: row.value, updatedAt: row.updatedAt } : null;
  }

  async set(
    chatId: number,
    key: ChatSettingKey,
    value: string,
    now: number,
  ): Promise<void> {
    if (!this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const bucket =
      this.db.chatSettings.get(chatId) ?? new Map<string, SettingRow>();
    this.db.chatSettings.set(chatId, bucket);
    bucket.set(key, { value, updatedAt: now });
  }

  async remove(chatId: number, key: ChatSettingKey): Promise<void> {
    const bucket = this.db.chatSettings.get(chatId);
    if (bucket === undefined) return;
    bucket.delete(key);
    if (bucket.size === 0) this.db.chatSettings.delete(chatId);
  }

  async listByChat(chatId: number): Promise<ChatSettingRow[]> {
    return [...(this.db.chatSettings.get(chatId)?.entries() ?? [])]
      .sort(([left], [right]) => compareCodeUnits(left, right))
      .map(([key, row]) => copyChatSetting({ chatId, key, ...row }));
  }
}
