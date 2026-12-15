import { and, asc, eq, lte, sql } from "drizzle-orm";

import { IMAGE_CACHE_BUDGET, IMAGE_CACHE_TOUCH_INTERVAL } from "../attachmentCache";
import type { AttachmentRepository } from "../ports";
import type { AttachmentRow } from "../types";
import { attachments } from "./schema";
import type { SqliteDb } from "./types";

export class SqliteAttachmentRepository implements AttachmentRepository {
  constructor(private readonly db: SqliteDb) {}

  async get(photoId: string, now: number): Promise<AttachmentRow | null> {
    await this.touch(photoId, now);
    const row = this.db
      .select()
      .from(attachments)
      .where(eq(attachments.photoId, photoId))
      .get();
    return row
      ? {
          photoId: row.photoId,
          contentType: row.contentType,
          base64: row.base64,
          updatedAt: row.updatedAt,
        }
      : null;
  }

  async touch(photoId: string, now: number): Promise<void> {
    this.db.update(attachments)
      .set({ updatedAt: now })
      .where(and(eq(attachments.photoId, photoId), lte(attachments.updatedAt, now - IMAGE_CACHE_TOUCH_INTERVAL)))
      .run();
  }

  async upsert(row: AttachmentRow): Promise<void> {
    this.db.transaction((tx) => {
      tx.insert(attachments)
        .values(row)
        .onConflictDoUpdate({
          target: attachments.photoId,
          set: {
            contentType: row.contentType,
            base64: row.base64,
            updatedAt: row.updatedAt,
          },
        })
        .run();
      const rows = tx.select({
        photoId: attachments.photoId,
        size: sql<number>`(length(${attachments.base64}) * 3 / 4) - case
          when substr(${attachments.base64}, -2) = '==' then 2
          when substr(${attachments.base64}, -1) = '=' then 1 else 0 end`,
      }).from(attachments).orderBy(asc(attachments.updatedAt), asc(attachments.photoId)).all();
      let total = rows.reduce((sum, item) => sum + item.size, 0);
      for (const item of rows) {
        if (total <= IMAGE_CACHE_BUDGET) break;
        tx.delete(attachments).where(eq(attachments.photoId, item.photoId)).run();
        total -= item.size;
      }
    });
  }

  async remove(photoId: string): Promise<void> {
    this.db.delete(attachments).where(eq(attachments.photoId, photoId)).run();
  }
}
