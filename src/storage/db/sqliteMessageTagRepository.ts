import { and, asc, eq } from "drizzle-orm";

import type { MessageTagRepository } from "../ports";
import type {
  ClientDataOrigin,
  MessageTagInput,
  MessageTagRow,
  ProjectedTagInput,
} from "../types";
import { toMessageTagRow } from "./mappers";
import { chats, messageTags } from "./schema";
import type { SqliteDb } from "./types";

/**
 * SQLite implementation of `MessageTagRepository`. Every write runs in one transaction, so a
 * failing replace leaves the previous rows untouched.
 */
export class SqliteMessageTagRepository implements MessageTagRepository {
  constructor(private readonly db: SqliteDb) {}

  async listByChat(chatId: number): Promise<MessageTagRow[]> {
    const rows = this.db
      .select()
      .from(messageTags)
      .where(eq(messageTags.chatId, chatId))
      .orderBy(asc(messageTags.target), asc(messageTags.tagKey))
      .all();
    return rows.map(toMessageTagRow);
  }

  async listAll(): Promise<MessageTagRow[]> {
    const rows = this.db
      .select()
      .from(messageTags)
      .orderBy(
        asc(messageTags.target),
        asc(messageTags.tagKey),
        asc(messageTags.chatId),
      )
      .all();
    return rows.map(toMessageTagRow);
  }

  async replaceForTarget(
    chatId: number,
    target: string,
    tags: readonly MessageTagInput[],
    origin: ClientDataOrigin,
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      const chat = tx
        .select({ id: chats.id })
        .from(chats)
        .where(eq(chats.id, chatId))
        .get();
      if (!chat) throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
      tx.delete(messageTags)
        .where(
          and(eq(messageTags.chatId, chatId), eq(messageTags.target, target)),
        )
        .run();
      for (const tag of tags) {
        tx.insert(messageTags)
          .values({
            chatId,
            target,
            tagKey: tag.tagKey,
            display: tag.display,
            origin,
            updatedAt: now,
          })
          .run();
      }
    });
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedTagInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(messageTags)
        .where(
          and(eq(messageTags.chatId, chatId), eq(messageTags.origin, "event")),
        )
        .run();
      for (const row of rows) {
        tx.insert(messageTags)
          .values({
            chatId,
            target: row.target,
            tagKey: row.tagKey,
            display: row.display,
            origin: "event",
            updatedAt: now,
          })
          .run();
      }
    });
  }
}
