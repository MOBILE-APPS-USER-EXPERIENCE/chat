import { attachmentBytes, IMAGE_CACHE_BUDGET, IMAGE_CACHE_TOUCH_INTERVAL } from "../storage/attachmentCache";
import type { AttachmentRepository } from "../storage/ports";
import type { AttachmentRow } from "../storage/types";
import { blobBase64 } from "../utils/blob-base64";
import { AccessDeniedError } from "./errors";
import { MAX_PHOTO_BYTES } from "./messageAttachments";
import type { BinaryResultLike } from "./ports";

type PhotoCacheDeps = {
  getRepository: () => AttachmentRepository | null;
  fetchPhoto: (photoId: string) => Promise<BinaryResultLike>;
  isCurrent: () => boolean;
  now: () => number;
};

/** Account-scoped read-through cache. The existing photo ID is the key for kind "photo". */
export class PhotoCache {
  private readonly memory = new Map<string, AttachmentRow>();
  private readonly pending = new Map<string, Promise<AttachmentRow>>();

  constructor(private readonly deps: PhotoCacheDeps) {}

  async get(photoId: string): Promise<AttachmentRow> {
    this.assertCurrent();
    const repository = this.deps.getRepository();
    if (!repository) throw new Error("Der lokale Bildspeicher ist noch nicht verfügbar.");
    const now = this.deps.now();
    const cached = this.memory.get(photoId);
    if (cached) {
      if (now - cached.updatedAt >= IMAGE_CACHE_TOUCH_INTERVAL) {
        await repository.touch(photoId, now);
        this.assertCurrent();
        cached.updatedAt = now;
      }

      this.memory.delete(photoId);
      this.memory.set(photoId, cached);
      return { ...cached };
    }
    const pending = this.pending.get(photoId);
    if (pending) return pending;
    const request = this.load(repository, photoId, now).finally(() => this.pending.delete(photoId));
    this.pending.set(photoId, request);
    return request;
  }

  private async load(repository: AttachmentRepository, photoId: string, now: number): Promise<AttachmentRow> {
    let row = await repository.get(photoId, now);
    this.assertCurrent();
    if (!row) {
      const binary = await this.deps.fetchPhoto(photoId);
      this.assertCurrent();
      const base64 = await blobBase64(binary.blob);
      this.assertCurrent();
      row = { photoId, contentType: binary.contentType, base64, updatedAt: this.deps.now() };
      await repository.upsert(row);
      this.assertCurrent();
    }
    this.memory.set(photoId, row);
    let size = [...this.memory.values()].reduce((total, item) => total + attachmentBytes(item.base64), 0);
    for (const [id, item] of this.memory) {
      if (size <= IMAGE_CACHE_BUDGET) break;
      this.memory.delete(id);
      size -= attachmentBytes(item.base64);
    }
    return { ...row };
  }

  private assertCurrent(): void {
    if (!this.deps.isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
  }
}

export async function photoForSaving(
  cache: PhotoCache, photoId: string, isNetworkError: (error: unknown) => boolean,
): Promise<AttachmentRow> {
  try {
    const photo = await cache.get(photoId);
    if (attachmentBytes(photo.base64) > MAX_PHOTO_BYTES) throw new Error("Der Anhang ist zu groß.");
    return photo;
  } catch (error) {
    if (isNetworkError(error)) throw new Error("Bild ist offline nicht verfügbar.");
    if (error instanceof AccessDeniedError) {
      throw new Error("Bild ist offline nicht verfügbar. Der Zugriff auf den Server ist derzeit eingeschränkt.");
    }
    throw error;
  }
}
