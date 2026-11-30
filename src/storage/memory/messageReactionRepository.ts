import type { MessageReactionRepository } from "../ports";
import type {
  ClientDataOrigin,
  MessageReactionRow,
  ProjectedReactionInput,
} from "../types";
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
    origin: row.origin,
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
  implements MessageReactionRepository
{
  constructor(private readonly db: MemoryDb) {}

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

  async setReaction(
    chatId: number,
    target: string,
    userid: string,
    emoji: string,
    active: boolean,
    origin: ClientDataOrigin,
    now: number,
  ): Promise<void> {
    if (!this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const bucket =
      this.db.messageReactions.get(chatId) ??
      new Map<string, MessageReactionRow>();
    this.db.messageReactions.set(chatId, bucket);
    const key = clientDataKey(target, userid, emoji);
    if (active) {
      bucket.set(key, { chatId, target, userid, emoji, origin, updatedAt: now });
    } else {
      bucket.delete(key);
    }
    if (bucket.size === 0) this.db.messageReactions.delete(chatId);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedReactionInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    // Build the next state first and swap it in at the end, so a rejected batch leaves the
    // previous rows untouched (the SQLite implementation gets this from its transaction).
    const next = new Map<string, MessageReactionRow>();
    for (const [key, row] of this.db.messageReactions.get(chatId) ?? []) {
      if (row.origin === "local") next.set(key, row);
    }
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
        origin: "event",
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.messageReactions.delete(chatId);
    else this.db.messageReactions.set(chatId, next);
  }
}
