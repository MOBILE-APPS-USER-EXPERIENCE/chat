import { asc, eq } from "drizzle-orm";

import type { ChatProjectionRepository } from "../ports";
import type { ChatProjectionRow, ProjectedChatDataInput } from "../types";
import { toChatProjectionRow } from "./mappers";
import {
  chatProjection,
  chats,
  messageReactions,
  messageTags,
  systemAdmins,
  systemSettings,
  userMetadata,
} from "./schema";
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

  async replaceAll(
    chatId: number,
    data: ProjectedChatDataInput,
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      const chat = tx
        .select({ id: chats.id })
        .from(chats)
        .where(eq(chats.id, chatId))
        .get();
      if (!chat) throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);

      tx.delete(messageTags).where(eq(messageTags.chatId, chatId)).run();
      for (const row of data.tags) {
        tx.insert(messageTags).values({
          chatId,
          target: row.target,
          tagKey: row.tagKey,
          display: row.display,
          updatedAt: now,
        }).run();
      }
      tx.delete(messageReactions).where(eq(messageReactions.chatId, chatId)).run();
      for (const row of data.reactions) {
        tx.insert(messageReactions).values({
          chatId,
          target: row.target,
          userid: row.userid.toLowerCase(),
          emoji: row.emoji,
          updatedAt: now,
        }).run();
      }
      tx.delete(systemAdmins).where(eq(systemAdmins.chatId, chatId)).run();
      for (const row of data.admins) {
        tx.insert(systemAdmins).values({
          chatId,
          userid: row.userid.toLowerCase(),
          isOwner: row.isOwner,
          updatedAt: now,
        }).run();
      }
      tx.delete(systemSettings).where(eq(systemSettings.chatId, chatId)).run();
      for (const row of data.settings) {
        tx.insert(systemSettings).values({
          chatId,
          key: row.key,
          value: row.value,
          updatedAt: now,
        }).run();
      }
      tx.delete(userMetadata).where(eq(userMetadata.chatId, chatId)).run();
      for (const row of data.metadata) {
        tx.insert(userMetadata).values({
          chatId,
          userid: row.userid.toLowerCase(),
          key: row.key,
          value: row.value,
          updatedAt: now,
        }).run();
      }

      tx.insert(chatProjection)
        .values({
          chatId,
          version: data.state.version,
          upToId: data.state.upToId,
          unreadCount: data.state.unreadCount,
          membersKey: data.state.membersKey,
          displayName: data.state.displayName,
          lastVisibleId: data.state.lastVisibleId,
          lastText: data.state.lastText,
          lastAuthor: data.state.lastAuthor,
          lastTime: data.state.lastTime,
          updatedAt: data.state.updatedAt,
        })
        .onConflictDoUpdate({
          target: chatProjection.chatId,
          set: {
            version: data.state.version,
            upToId: data.state.upToId,
            unreadCount: data.state.unreadCount,
            membersKey: data.state.membersKey,
            displayName: data.state.displayName,
            lastVisibleId: data.state.lastVisibleId,
            lastText: data.state.lastText,
            lastAuthor: data.state.lastAuthor,
            lastTime: data.state.lastTime,
            updatedAt: data.state.updatedAt,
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
