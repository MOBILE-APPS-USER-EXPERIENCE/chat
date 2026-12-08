import type { AttachmentRepository } from "../ports";
import type { AttachmentRow } from "../types";
import { MemoryDb } from "./memoryStorage";

export class MemoryAttachmentRepository implements AttachmentRepository {
  constructor(private readonly db: MemoryDb) {}

  async get(photoId: string): Promise<AttachmentRow | null> {
    const row = this.db.attachments.get(photoId);
    return row ? { ...row } : null;
  }

  async upsert(row: AttachmentRow): Promise<void> {
    this.db.attachments.set(row.photoId, { ...row });
  }

  async remove(photoId: string): Promise<void> {
    this.db.attachments.delete(photoId);
  }
}
