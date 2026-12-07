import type { ChatProjectionRepository } from "../ports";
import type { ChatProjectionRow } from "../types";
import { MemoryDb } from "./memoryStorage";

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

  async listAll(): Promise<ChatProjectionRow[]> {
    return [...this.db.chatProjections.values()]
      .sort((left, right) => left.chatId - right.chatId)
      .map(copyProjection);
  }
}
