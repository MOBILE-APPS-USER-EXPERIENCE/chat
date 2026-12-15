import type { MainChatMediaRepository } from "../ports";
import type { MainChatMediaEvent } from "../types";
import type { MemoryDb } from "./memoryStorage";

export class MemoryMainChatMediaRepository implements MainChatMediaRepository {
  constructor(private readonly db: MemoryDb) {}

  async list(): Promise<MainChatMediaEvent[]> {
    return [...this.db.mainChatMedia.values()].sort((a, b) => a.id - b.id).map((row) => ({ ...row }));
  }

  async append(rows: readonly MainChatMediaEvent[], _now: number): Promise<void> {
    for (const row of rows) {
      if (!this.db.mainChatMedia.has(row.id)) this.db.mainChatMedia.set(row.id, { ...row });
    }
  }
}
