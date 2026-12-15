import type { AccountStorage, AccountStorageFactory } from "../ports";
import { MemoryChatProjectionRepository } from "./chatProjectionRepository";
import { MemoryChatRepository } from "./chatRepository";
import { MemoryDb } from "./memoryStorage";
import { MemoryMessageReactionRepository } from "./messageReactionRepository";
import { MemoryMessageRepository } from "./messageRepository";
import { MemoryMessageTagRepository } from "./messageTagRepository";
import { MemoryOutboxRepository } from "./outboxRepository";
import { MemoryProfileRepository } from "./profileRepository";
import {
  MemoryAccountSettingsRepository,
  MemoryChatSettingsRepository,
} from "./settingsRepository";
import {
  MemorySystemAdminRepository,
  MemorySystemSettingRepository,
  MemoryUserMetadataRepository,
} from "./systemProjectionRepositories";
import { MemoryAttachmentRepository } from "./attachmentRepository";
import { MemoryMainChatMediaRepository } from "./mainChatMediaRepository";

function createStorage(db: MemoryDb): AccountStorage {
  return {
    chats: new MemoryChatRepository(db),
    profiles: new MemoryProfileRepository(db),
    messages: new MemoryMessageRepository(db),
    outbox: new MemoryOutboxRepository(db),
    accountSettings: new MemoryAccountSettingsRepository(db),
    chatSettings: new MemoryChatSettingsRepository(db),
    messageTags: new MemoryMessageTagRepository(db),
    messageReactions: new MemoryMessageReactionRepository(db),
    chatProjections: new MemoryChatProjectionRepository(db),
    systemAdmins: new MemorySystemAdminRepository(db),
    systemSettings: new MemorySystemSettingRepository(db),
    userMetadata: new MemoryUserMetadataRepository(db),
    attachments: new MemoryAttachmentRepository(db),
    mainChatMedia: new MemoryMainChatMediaRepository(db),
    close: async () => {},
  };
}

export function createMemoryAccountStorage(): AccountStorage {
  return createStorage(new MemoryDb());
}

export class MemoryAccountStorageFactory implements AccountStorageFactory {
  private readonly databases = new Map<string, MemoryDb>();

  async open(accountId: string) {
    const db = this.databases.get(accountId) ?? new MemoryDb();
    this.databases.set(accountId, db);
    return createStorage(db);
  }

  async destroy(accountId: string) {
    this.databases.delete(accountId);
  }
}
