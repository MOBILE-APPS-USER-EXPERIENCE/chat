import { eq } from "drizzle-orm";

import type { AttachmentRepository } from "../ports";
import type { AttachmentRow } from "../types";
import { attachments } from "./schema";
import type { SqliteDb } from "./types";

export class SqliteAttachmentRepository implements AttachmentRepository {
  constructor(private readonly db: SqliteDb) {}

  async get(photoId: string): Promise<AttachmentRow | null> {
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

  async upsert(row: AttachmentRow): Promise<void> {
    this.db
      .insert(attachments)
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
  }

  async remove(photoId: string): Promise<void> {
    this.db.delete(attachments).where(eq(attachments.photoId, photoId)).run();
  }
}
