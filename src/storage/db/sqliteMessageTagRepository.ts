import { asc, eq } from "drizzle-orm";

import type { MessageTagRepository } from "../ports";
import type { MessageTagRow, ProjectedTagInput } from "../types";
import { toMessageTagRow } from "./mappers";
import { messageTags } from "./schema";
import type { SqliteDb } from "./types";

/**
 * SQLite implementation of `MessageTagRepository`. The only write replaces all rows of a chat
 * in one transaction, so a failing replace leaves the previous rows untouched. An unknown chat
 * fails on the foreign key when there is a row to insert.
 */
export class SqliteMessageTagRepository implements MessageTagRepository {
  constructor(private readonly db: SqliteDb) { }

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

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedTagInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(messageTags).where(eq(messageTags.chatId, chatId)).run();
      for (const row of rows) {
        tx.insert(messageTags)
          .values({
            chatId,
            target: row.target,
            tagKey: row.tagKey,
            display: row.display,
            updatedAt: now,
          })
          .run();
      }
    });
  }
}
