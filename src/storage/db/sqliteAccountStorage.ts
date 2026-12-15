import type { AccountStorage, AccountStorageFactory } from "../ports";
import { deleteAccountDatabase, openAccountDatabase } from "./openDatabase";
import { SqliteChatProjectionRepository } from "./sqliteChatProjectionRepository";
import { SqliteChatRepository } from "./sqliteChatRepository";
import { SqliteMessageReactionRepository } from "./sqliteMessageReactionRepository";
import { SqliteMessageRepository } from "./sqliteMessageRepository";
import { SqliteMessageTagRepository } from "./sqliteMessageTagRepository";
import { SqliteOutboxRepository } from "./sqliteOutboxRepository";
import { SqliteProfileRepository } from "./sqliteProfileRepository";
import {
  SqliteAccountSettingsRepository,
  SqliteChatSettingsRepository,
} from "./sqliteSettingsRepository";
import {
  SqliteSystemAdminRepository,
  SqliteSystemSettingRepository,
  SqliteUserMetadataRepository,
} from "./sqliteSystemProjectionRepositories";
import type { SqliteDb } from "./types";
import { SqliteAttachmentRepository } from "./sqliteAttachmentRepository";
import { SqliteMainChatMediaRepository } from "./sqliteMainChatMediaRepository";

/**
 * Composes the SQLite repositories over one connection. `close` releases the shared handle
 * returned by `openAccountDatabase`, so concurrent users of the same account share the open.
 */
export function createSqliteAccountStorage(
  db: SqliteDb,
  close: () => Promise<void>,
): AccountStorage {
  return {
    chats: new SqliteChatRepository(db),
    profiles: new SqliteProfileRepository(db),
    messages: new SqliteMessageRepository(db),
    outbox: new SqliteOutboxRepository(db),
    accountSettings: new SqliteAccountSettingsRepository(db),
    chatSettings: new SqliteChatSettingsRepository(db),
    messageTags: new SqliteMessageTagRepository(db),
    messageReactions: new SqliteMessageReactionRepository(db),
    chatProjections: new SqliteChatProjectionRepository(db),
    systemAdmins: new SqliteSystemAdminRepository(db),
    systemSettings: new SqliteSystemSettingRepository(db),
    userMetadata: new SqliteUserMetadataRepository(db),
    attachments: new SqliteAttachmentRepository(db),
    mainChatMedia: new SqliteMainChatMediaRepository(db),
    close,
  };
}

/**
 * Factory on top of `openAccountDatabase`/`deleteAccountDatabase`. This is the only module in
 * the SQLite backend that may import `openDatabase`.
 */
export class SqliteAccountStorageFactory implements AccountStorageFactory {
  async open(accountId: string): Promise<AccountStorage> {
    const { db, close } = await openAccountDatabase(accountId);
    return createSqliteAccountStorage(db, close);
  }

  async destroy(accountId: string): Promise<void> {
    await deleteAccountDatabase(accountId);
  }
}

/** Entry point for the lazy dynamic import in `accountStorage.ts`. */
export function createSqliteFactory(): AccountStorageFactory {
  return new SqliteAccountStorageFactory();
}
