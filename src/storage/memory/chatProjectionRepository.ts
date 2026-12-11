import type { ChatProjectionRepository } from "../ports";
import type {
  ChatProjectionRow,
  ProjectedChatDataInput,
} from "../types";
import { clientDataKey, MemoryDb } from "./memoryStorage";

function copyProjection(row: ChatProjectionRow): ChatProjectionRow {
  return {
    chatId: row.chatId,
    version: row.version,
    upToId: row.upToId,
    unreadCount: row.unreadCount,
    membersKey: row.membersKey,
    displayName: row.displayName,
    lastVisibleId: row.lastVisibleId,
    lastText: row.lastText,
    lastAuthor: row.lastAuthor,
    lastTime: row.lastTime,
    updatedAt: row.updatedAt,
  };
}

/** Memory implementation of `ChatProjectionRepository`. */
export class MemoryChatProjectionRepository implements ChatProjectionRepository {
  constructor(private readonly db: MemoryDb) {}

  async get(chatId: number): Promise<ChatProjectionRow | null> {
    const row = this.db.chatProjections.get(chatId);
    return row ? copyProjection(row) : null;
  }

  async upsert(row: ChatProjectionRow): Promise<void> {
    if (!this.db.chats.has(row.chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${row.chatId}`);
    }
    this.db.chatProjections.set(row.chatId, copyProjection(row));
  }

  async replaceAll(
    chatId: number,
    data: ProjectedChatDataInput,
    now: number,
  ): Promise<void> {
    if (!this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }

    const tags = new Map();
    for (const row of data.tags) {
      const key = clientDataKey(row.target, row.tagKey);
      if (tags.has(key)) throw new Error(`UNIQUE constraint failed: message_tags ${key}`);
      tags.set(key, { chatId, target: row.target, tagKey: row.tagKey, display: row.display, updatedAt: now });
    }
    const reactions = new Map();
    for (const row of data.reactions) {
      const key = clientDataKey(row.target, row.userid.toLowerCase(), row.emoji);
      if (reactions.has(key)) throw new Error(`UNIQUE constraint failed: message_reactions ${key}`);
      reactions.set(key, { chatId, target: row.target, userid: row.userid.toLowerCase(), emoji: row.emoji, updatedAt: now });
    }
    const admins = new Map();
    for (const row of data.admins) {
      const userid = row.userid.toLowerCase();
      if (admins.has(userid)) throw new Error(`UNIQUE constraint failed: system_admins ${userid}`);
      admins.set(userid, { chatId, userid, isOwner: row.isOwner, updatedAt: now });
    }
    const settings = new Map();
    for (const row of data.settings) {
      if (settings.has(row.key)) throw new Error(`UNIQUE constraint failed: system_settings ${row.key}`);
      settings.set(row.key, { chatId, key: row.key, value: row.value, updatedAt: now });
    }
    const metadata = new Map();
    for (const row of data.metadata) {
      const key = clientDataKey(row.userid.toLowerCase(), row.key);
      if (metadata.has(key)) throw new Error(`UNIQUE constraint failed: user_metadata ${key}`);
      metadata.set(key, { chatId, userid: row.userid.toLowerCase(), key: row.key, value: row.value, updatedAt: now });
    }

    if (tags.size === 0) this.db.messageTags.delete(chatId);
    else this.db.messageTags.set(chatId, tags);
    if (reactions.size === 0) this.db.messageReactions.delete(chatId);
    else this.db.messageReactions.set(chatId, reactions);
    if (admins.size === 0) this.db.systemAdmins.delete(chatId);
    else this.db.systemAdmins.set(chatId, admins);
    if (settings.size === 0) this.db.systemSettings.delete(chatId);
    else this.db.systemSettings.set(chatId, settings);
    if (metadata.size === 0) this.db.userMetadata.delete(chatId);
    else this.db.userMetadata.set(chatId, metadata);
    this.db.chatProjections.set(chatId, copyProjection(data.state));
  }

  async listAll(): Promise<ChatProjectionRow[]> {
    return [...this.db.chatProjections.values()]
      .sort((left, right) => left.chatId - right.chatId)
      .map(copyProjection);
  }
}
