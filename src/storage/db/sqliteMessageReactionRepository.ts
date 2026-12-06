import { asc, eq } from "drizzle-orm";

import type { MessageReactionRepository } from "../ports";
import type { MessageReactionRow, ProjectedReactionInput } from "../types";
import { toMessageReactionRow } from "./mappers";
import { messageReactions } from "./schema";
import type { SqliteDb } from "./types";

/**
 * SQLite implementation of `MessageReactionRepository`. The only write replaces all rows of a
 * chat in one transaction (same rules as the tag repository).
 */
export class SqliteMessageReactionRepository
  implements MessageReactionRepository {
  constructor(private readonly db: SqliteDb) { }

  async listByChat(chatId: number): Promise<MessageReactionRow[]> {
    const rows = this.db
      .select()
      .from(messageReactions)
      .where(eq(messageReactions.chatId, chatId))
      .orderBy(
        asc(messageReactions.target),
        asc(messageReactions.userid),
        asc(messageReactions.emoji),
      )
      .all();
    return rows.map(toMessageReactionRow);
  }

  async listAll(): Promise<MessageReactionRow[]> {
    const rows = this.db
      .select()
      .from(messageReactions)
      .orderBy(
        asc(messageReactions.target),
        asc(messageReactions.userid),
        asc(messageReactions.emoji),
        asc(messageReactions.chatId),
      )
      .all();
    return rows.map(toMessageReactionRow);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedReactionInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(messageReactions)
        .where(eq(messageReactions.chatId, chatId))
        .run();
      for (const row of rows) {
        tx.insert(messageReactions)
          .values({
            chatId,
            target: row.target,
            userid: row.userid,
            emoji: row.emoji,
            updatedAt: now,
          })
          .run();
      }
    });
  }
}
