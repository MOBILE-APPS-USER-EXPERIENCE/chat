import { asc, eq } from "drizzle-orm";

import type { ChatProjectionRepository } from "../ports";
import type { ChatProjectionRow } from "../types";
import { toChatProjectionRow } from "./mappers";
import { chatProjection, chats } from "./schema";
import type { SqliteDb } from "./types";

/**
 * SQLite implementation of `ChatProjectionRepository`. `upsert` checks the chat explicitly, so an
 * unknown chat throws the same error as the other repositories instead of a raw foreign-key
 * failure.
 */
export class SqliteChatProjectionRepository implements ChatProjectionRepository {
  constructor(private readonly db: SqliteDb) {}

  async get(chatId: number): Promise<ChatProjectionRow | null> {
    const row = this.db
      .select()
      .from(chatProjection)
      .where(eq(chatProjection.chatId, chatId))
      .get();
    return row ? toChatProjectionRow(row) : null;
  }

  async upsert(row: ChatProjectionRow): Promise<void> {
    this.db.transaction((tx) => {
      const chat = tx
        .select({ id: chats.id })
        .from(chats)
        .where(eq(chats.id, row.chatId))
        .get();
      if (!chat) throw new Error(`FOREIGN KEY: unknown chat ${row.chatId}`);
      tx.insert(chatProjection)
        .values({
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
        })
        .onConflictDoUpdate({
          target: chatProjection.chatId,
          set: {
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
          },
        })
        .run();
    });
  }

  async listAll(): Promise<ChatProjectionRow[]> {
    const rows = this.db
      .select()
      .from(chatProjection)
      .orderBy(asc(chatProjection.chatId))
      .all();
    return rows.map(toChatProjectionRow);
  }
}
