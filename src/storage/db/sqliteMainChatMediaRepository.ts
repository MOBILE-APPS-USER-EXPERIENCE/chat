import { asc } from "drizzle-orm";

import type { MainChatMediaRepository } from "../ports";
import type { MainChatMediaEvent } from "../types";
import { mainChatMediaEvents } from "./schema";
import type { SqliteDb } from "./types";

export class SqliteMainChatMediaRepository implements MainChatMediaRepository {
  constructor(private readonly db: SqliteDb) {}

  async list(): Promise<MainChatMediaEvent[]> {
    return this.db.select({
      id: mainChatMediaEvents.id,
      userHash: mainChatMediaEvents.userHash,
      text: mainChatMediaEvents.text,
      photoId: mainChatMediaEvents.photoId,
    }).from(mainChatMediaEvents).orderBy(asc(mainChatMediaEvents.id)).all();
  }

  async append(rows: readonly MainChatMediaEvent[], now: number): Promise<void> {
    this.db.transaction((tx) => {
      for (const row of rows) {
        tx.insert(mainChatMediaEvents).values({ ...row, updatedAt: now }).onConflictDoNothing().run();
      }
    });
  }
}
