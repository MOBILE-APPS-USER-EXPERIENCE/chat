import { and, asc, eq } from "drizzle-orm";

import type {
  AccountSettingsRepository,
  ChatSettingsRepository,
} from "../ports";
import type { AccountSettingKey, ChatSettingKey } from "../settingsRegistry";
import type { ChatSettingRow, SettingRow } from "../types";
import { toChatSettingRow, toSettingRow } from "./mappers";
import { accountSettings, chatSettings, chats } from "./schema";
import type { SqliteDb } from "./types";

/** SQLite implementation of `AccountSettingsRepository`. */
export class SqliteAccountSettingsRepository
  implements AccountSettingsRepository
{
  constructor(private readonly db: SqliteDb) {}

  async get(key: AccountSettingKey): Promise<SettingRow | null> {
    const row = this.db
      .select()
      .from(accountSettings)
      .where(eq(accountSettings.key, key))
      .get();
    return row ? toSettingRow(row) : null;
  }

  async set(key: AccountSettingKey, value: string, now: number): Promise<void> {
    this.db
      .insert(accountSettings)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: accountSettings.key,
        set: { value, updatedAt: now },
      })
      .run();
  }

  async remove(key: AccountSettingKey): Promise<void> {
    this.db.delete(accountSettings).where(eq(accountSettings.key, key)).run();
  }
}

/**
 * SQLite implementation of `ChatSettingsRepository`. `set` checks the chat explicitly before
 * writing, so an unknown chat throws the same error as the other repositories instead of a raw
 * foreign-key failure.
 */
export class SqliteChatSettingsRepository implements ChatSettingsRepository {
  constructor(private readonly db: SqliteDb) {}

  async get(chatId: number, key: ChatSettingKey): Promise<SettingRow | null> {
    const row = this.db
      .select()
      .from(chatSettings)
      .where(and(eq(chatSettings.chatId, chatId), eq(chatSettings.key, key)))
      .get();
    return row ? toSettingRow(row) : null;
  }

  async set(
    chatId: number,
    key: ChatSettingKey,
    value: string,
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      const chat = tx
        .select({ id: chats.id })
        .from(chats)
        .where(eq(chats.id, chatId))
        .get();
      if (!chat) throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
      tx.insert(chatSettings)
        .values({ chatId, key, value, updatedAt: now })
        .onConflictDoUpdate({
          target: [chatSettings.chatId, chatSettings.key],
          set: { value, updatedAt: now },
        })
        .run();
    });
  }

  async remove(chatId: number, key: ChatSettingKey): Promise<void> {
    this.db
      .delete(chatSettings)
      .where(and(eq(chatSettings.chatId, chatId), eq(chatSettings.key, key)))
      .run();
  }

  async listByChat(chatId: number): Promise<ChatSettingRow[]> {
    const rows = this.db
      .select()
      .from(chatSettings)
      .where(eq(chatSettings.chatId, chatId))
      .orderBy(asc(chatSettings.key))
      .all();
    return rows.map(toChatSettingRow);
  }
}
