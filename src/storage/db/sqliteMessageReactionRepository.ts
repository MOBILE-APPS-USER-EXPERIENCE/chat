import { and, asc, eq } from "drizzle-orm";

import type { MessageReactionRepository } from "../ports";
import type {
  ClientDataOrigin,
  MessageReactionRow,
  ProjectedReactionInput,
} from "../types";
import { toMessageReactionRow } from "./mappers";
import { chats, messageReactions } from "./schema";
import type { SqliteDb } from "./types";

/**
 * SQLite implementation of `MessageReactionRepository`. `setReaction` upserts or deletes one
 * row, so calling it twice with the same arguments is a no-op the second time.
 */
export class SqliteMessageReactionRepository
  implements MessageReactionRepository
{
  constructor(private readonly db: SqliteDb) {}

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

  async setReaction(
    chatId: number,
    target: string,
    userid: string,
    emoji: string,
    active: boolean,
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
      if (!active) {
        tx.delete(messageReactions)
          .where(
            and(
              eq(messageReactions.chatId, chatId),
              eq(messageReactions.target, target),
              eq(messageReactions.userid, userid),
              eq(messageReactions.emoji, emoji),
            ),
          )
          .run();
        return;
      }
      tx.insert(messageReactions)
        .values({ chatId, target, userid, emoji, origin, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            messageReactions.chatId,
            messageReactions.target,
            messageReactions.userid,
            messageReactions.emoji,
          ],
          set: { origin, updatedAt: now },
        })
        .run();
    });
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedReactionInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(messageReactions)
        .where(
          and(
            eq(messageReactions.chatId, chatId),
            eq(messageReactions.origin, "event"),
          ),
        )
        .run();
      for (const row of rows) {
        tx.insert(messageReactions)
          .values({
            chatId,
            target: row.target,
            userid: row.userid,
            emoji: row.emoji,
            origin: "event",
            updatedAt: now,
          })
          .run();
      }
    });
  }
}
