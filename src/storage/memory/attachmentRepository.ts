import type { AttachmentRepository } from "../ports";
import type { AttachmentRow } from "../types";
import { attachmentBytes, IMAGE_CACHE_BUDGET, IMAGE_CACHE_TOUCH_INTERVAL } from "../attachmentCache";
import { MemoryDb } from "./memoryStorage";

export class MemoryAttachmentRepository implements AttachmentRepository {
  constructor(private readonly db: MemoryDb) {}

  async get(photoId: string, now: number): Promise<AttachmentRow | null> {
    const row = this.db.attachments.get(photoId);
    if (row && now - row.updatedAt >= IMAGE_CACHE_TOUCH_INTERVAL) row.updatedAt = now;
    return row ? { ...row } : null;
  }

  async touch(photoId: string, now: number): Promise<void> {
    const row = this.db.attachments.get(photoId);
    if (row && now - row.updatedAt >= IMAGE_CACHE_TOUCH_INTERVAL) row.updatedAt = now;
  }

  async upsert(row: AttachmentRow): Promise<void> {
    this.db.attachments.set(row.photoId, { ...row });
    const rows = [...this.db.attachments.values()].sort(
      (a, b) => a.updatedAt - b.updatedAt || (a.photoId < b.photoId ? -1 : a.photoId > b.photoId ? 1 : 0),
    );
    let total = rows.reduce((sum, item) => sum + attachmentBytes(item.base64), 0);
    for (const item of rows) {
      if (total <= IMAGE_CACHE_BUDGET) break;
      this.db.attachments.delete(item.photoId);
      total -= attachmentBytes(item.base64);
    }
  }

  async remove(photoId: string): Promise<void> {
    this.db.attachments.delete(photoId);
  }
}
