import type { MessageReactionRepository } from "../ports";
import type { MessageReactionRow, ProjectedReactionInput } from "../types";
import {
  MemoryDb,
  clientDataKey,
  compareCodeUnits,
} from "./memoryStorage";

function copyReaction(row: MessageReactionRow): MessageReactionRow {
  return {
    chatId: row.chatId,
    target: row.target,
    userid: row.userid,
    emoji: row.emoji,
    updatedAt: row.updatedAt,
  };
}

/** Order: target, userid, emoji, then chat id, plain code-unit comparison. */
function compareReactions(
  left: MessageReactionRow,
  right: MessageReactionRow,
): number {
  return (
    compareCodeUnits(left.target, right.target) ||
    compareCodeUnits(left.userid, right.userid) ||
    compareCodeUnits(left.emoji, right.emoji) ||
    left.chatId - right.chatId
  );
}

/** Memory implementation of `MessageReactionRepository`. */
export class MemoryMessageReactionRepository
  implements MessageReactionRepository {
  constructor(private readonly db: MemoryDb) { }

  async listByChat(chatId: number): Promise<MessageReactionRow[]> {
    return [...(this.db.messageReactions.get(chatId)?.values() ?? [])]
      .sort(compareReactions)
      .map(copyReaction);
  }

  async listAll(): Promise<MessageReactionRow[]> {
    return [...this.db.messageReactions.values()]
      .flatMap((bucket) => [...bucket.values()])
      .sort(compareReactions)
      .map(copyReaction);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedReactionInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const next = new Map<string, MessageReactionRow>();
    for (const row of rows) {
      const key = clientDataKey(row.target, row.userid, row.emoji);
      if (next.has(key)) {
        throw new Error(`UNIQUE constraint failed: message_reactions ${key}`);
      }
      next.set(key, {
        chatId,
        target: row.target,
        userid: row.userid,
        emoji: row.emoji,
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.messageReactions.delete(chatId);
    else this.db.messageReactions.set(chatId, next);
  }
}
