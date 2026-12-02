import type { MessageTagRepository } from "../ports";
import type { MessageTagRow, ProjectedTagInput } from "../types";
import {
  MemoryDb,
  clientDataKey,
  compareCodeUnits,
} from "./memoryStorage";

function copyTag(row: MessageTagRow): MessageTagRow {
  return {
    chatId: row.chatId,
    target: row.target,
    tagKey: row.tagKey,
    display: row.display,
    updatedAt: row.updatedAt,
  };
}

/** Order: target, then tag key, then chat id, plain code-unit comparison. */
function compareTags(left: MessageTagRow, right: MessageTagRow): number {
  return (
    compareCodeUnits(left.target, right.target) ||
    compareCodeUnits(left.tagKey, right.tagKey) ||
    left.chatId - right.chatId
  );
}

/** Memory implementation of `MessageTagRepository`. */
export class MemoryMessageTagRepository implements MessageTagRepository {
  constructor(private readonly db: MemoryDb) { }

  async listByChat(chatId: number): Promise<MessageTagRow[]> {
    return [...(this.db.messageTags.get(chatId)?.values() ?? [])]
      .sort(compareTags)
      .map(copyTag);
  }

  async listAll(): Promise<MessageTagRow[]> {
    return [...this.db.messageTags.values()]
      .flatMap((bucket) => [...bucket.values()])
      .sort(compareTags)
      .map(copyTag);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedTagInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    // Build the next state first and swap it in at the end, so a rejected batch leaves the
    // previous rows untouched (the SQLite implementation gets this from its transaction).
    const next = new Map<string, MessageTagRow>();
    for (const row of rows) {
      const key = clientDataKey(row.target, row.tagKey);
      if (next.has(key)) {
        throw new Error(`UNIQUE constraint failed: message_tags ${key}`);
      }
      next.set(key, {
        chatId,
        target: row.target,
        tagKey: row.tagKey,
        display: row.display,
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.messageTags.delete(chatId);
    else this.db.messageTags.set(chatId, next);
  }
}
