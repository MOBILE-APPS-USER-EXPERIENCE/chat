import { buildEventText, decodeText, validateEvent, type NewEnvelopeEvent } from "../envelope";
import type { MainChatMediaRepository } from "../storage/ports";
import type { MainChatMediaEvent, RawMessageInput } from "../storage/types";
import { attachmentBytes, IMAGE_CACHE_BUDGET } from "../storage/attachmentCache";

export const MAIN_CHAT_ID = 0;
export const EMPTY_GALLERY: readonly CatalogImage[] = [];

export type CatalogImage = {
  id: string;
  name: string;
  photoId: string;
  publisher: string;
};

type Selection = { image: string | null; eventId: string };
type MediaWrite = Extract<NewEnvelopeEvent, { type: "gallery.add" | "gallery.remove" | "profile.image" }>;

export type SharedImageApi = {
  read(fromId: number): Promise<RawMessageInput[]>;
  publish(text: string, photo?: string, chatId?: number): Promise<void>;
  download(photoId: string): Promise<string>;
};

type MediaStorage = {
  getRepository: () => MainChatMediaRepository | null;
  isCurrent: () => boolean;
  now: () => number;
};

/** Rebuilds the image catalog and selections from the account's Main Chat. */
export class SharedImages {
  private cursor = 0;
  private gallery: readonly CatalogImage[] = EMPTY_GALLERY;
  private readonly images = new Map<string, CatalogImage>();
  private readonly seen = new Set<string>();
  private readonly selections = new Map<string, Selection>();
  private pending?: Selection;
  private readonly sources = new Map<string, string>();
  private readonly downloads = new Map<string, Promise<void>>();
  private refreshTask?: Promise<void>;
  private restoreTask?: Promise<void>;
  private restored = false;
  private writing = false;

  constructor(
    private readonly api: SharedImageApi,
    private readonly ownHash: string | undefined,
    private readonly newId: () => string,
    private readonly notify: () => void,
    private readonly storage: MediaStorage,
  ) {}

  catalog(): readonly CatalogImage[] {
    return this.gallery;
  }

  avatar(hash: string): string | undefined {
    const selection = (hash === this.ownHash ? this.pending : undefined) ?? this.selections.get(hash);
    const id = selection?.image;
    return id && this.images.has(id) ? id : undefined;
  }

  source(imageId: string): string | undefined {
    const photoId = this.images.get(imageId)?.photoId;
    return photoId ? this.photoSource(photoId) : undefined;
  }

  photoSource(photoId: string): string | undefined {
    return this.sources.get(photoId);
  }

  refresh(): Promise<void> {
    if (this.refreshTask === undefined) {
      this.refreshTask = this.readNewEvents().finally(() => { this.refreshTask = undefined; });
    }
    return this.refreshTask;
  }

  restore(): Promise<void> {
    if (this.restored) return Promise.resolve();
    if (!this.restoreTask) {
      const repository = this.storage.getRepository();
      if (!repository) return Promise.reject(new Error("Der lokale Bildspeicher ist noch nicht verfügbar."));
      this.restoreTask = repository.list().then((rows) => {
        if (!this.storage.isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
        this.applyRows(rows);
        this.restored = true;
      }).finally(() => { this.restoreTask = undefined; });
    }
    return this.restoreTask;
  }

  owns(image: CatalogImage): boolean {
    return this.ownHash === image.publisher;
  }

  async add(name: string, photo: string): Promise<void> {
    await this.send({ type: "gallery.add", payload: { name } }, photo);
  }

  async remove(image: string): Promise<void> {
    const entry = this.images.get(image);
    if (!entry || !this.owns(entry)) throw new Error("Du kannst nur selbst veröffentlichte Bilder entfernen.");
    await this.send({ type: "gallery.remove", payload: { image } });
  }

  async selectAvatar(image: string | null): Promise<void> {
    if (image !== null && !this.images.has(image)) throw new Error("Das Bild ist in der Galerie nicht mehr verfügbar.");
    await this.send({ type: "profile.image", payload: { image } });
  }

  async publishChatImage(chatId: number, photo: string): Promise<void> {
    const text = buildEventText(this.newId(), { type: "chat.image", payload: {} });
    await this.api.publish(text, photo, chatId);
  }

  async load(imageId: string): Promise<void> {
    const photoId = this.images.get(imageId)?.photoId;
    if (photoId) await this.loadPhoto(photoId);
  }

  async loadPhoto(photoId: string): Promise<void> {
    const existing = this.downloads.get(photoId);
    if (existing !== undefined) return existing;
    const request = this.api.download(photoId).then((source) => {
      this.sources.delete(photoId);
      this.sources.set(photoId, source);
      let total = [...this.sources.values()].reduce(
        (sum, uri) => sum + attachmentBytes(uri.slice(uri.indexOf(",") + 1)), 0,
      );
      for (const [id, uri] of this.sources) {
        if (total <= IMAGE_CACHE_BUDGET) break;
        this.sources.delete(id);
        total -= attachmentBytes(uri.slice(uri.indexOf(",") + 1));
      }
      this.notify();
    }).finally(() => { this.downloads.delete(photoId); });
    this.downloads.set(photoId, request);
    return request;
  }

  private async send(event: MediaWrite, photo?: string): Promise<void> {
    if (!this.ownHash) throw new Error("Dein Profil ist noch nicht verfügbar.");
    if (this.writing) throw new Error("Ein Bild wird bereits gespeichert.");
    const id = this.newId();
    const text = buildEventText(id, event);
    this.writing = true;
    try {
      await this.api.publish(text, photo);
      if (event.type === "profile.image" && !this.seen.has(this.eventKey(this.ownHash, id))) {
        this.pending = { image: event.payload.image, eventId: id };
        this.notify();
      }
      // Another read may be in progress. That result can predate the post.
      const currentRead = this.refreshTask;
      const nextRead = currentRead ? currentRead.catch(() => undefined).then(() => this.refresh()) : this.refresh();
      void nextRead.catch(() => {
        // The next regular sync retries the read without resending the write.
      });
    } finally {
      this.writing = false;
    }
  }

  private eventKey(hash: string, id: string): string {
    return `${hash}:${id}`;
  }

  private async readNewEvents(): Promise<void> {
    await this.restore();
    const rows = await this.api.read(this.cursor);
    if (!this.storage.isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
    const repository = this.storage.getRepository();
    if (!repository) throw new Error("Der lokale Bildspeicher ist noch nicht verfügbar.");
    const media: MainChatMediaEvent[] = [];
    for (const { id, userHash, text, photoId } of rows) {
      if (id <= this.cursor || !userHash || !text?.startsWith("cc1.")) continue;
      const decoded = decodeText(text);
      if (!decoded.ok) continue;
      const validated = validateEvent(decoded.event);
      if (!validated.ok || !validated.known ||
        (validated.event.type !== "gallery.add" && validated.event.type !== "gallery.remove" &&
          validated.event.type !== "profile.image")) continue;
      media.push({ id, userHash, text, photoId });
    }
    await repository.append(media, this.storage.now());
    if (!this.storage.isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
    this.applyRows(rows);
  }

  private applyRows(rows: readonly Pick<RawMessageInput, "id" | "userHash" | "text" | "photoId">[]): void {
    let galleryChanged = false;
    let changed = false;
    for (const { id, userHash, text, photoId } of rows) {
      if (id <= this.cursor) continue;
      this.cursor = id;
      if (!userHash || !text?.startsWith("cc1.")) continue;
      const decoded = decodeText(text);
      if (!decoded.ok) continue;
      const validated = validateEvent(decoded.event);
      if (!validated.ok || !validated.known) continue;
      const event = validated.event;
      const key = this.eventKey(userHash, event.id);
      if (this.seen.has(key)) continue;
      switch (event.type) {
        case "gallery.add":
          if (!photoId) continue;
          this.images.set(key, { id: key, photoId, publisher: userHash, ...event.payload });
          galleryChanged = true;
          break;
        case "gallery.remove":
          if (this.images.get(event.payload.image)?.publisher !== userHash) continue;
          galleryChanged = this.images.delete(event.payload.image) || galleryChanged;
          break;
        case "profile.image":
          if (event.payload.image === null || this.images.has(event.payload.image)) {
            this.selections.set(userHash, { image: event.payload.image, eventId: event.id });
          }
          if (userHash === this.ownHash && this.pending?.eventId === event.id) this.pending = undefined;
          break;
        default:
          continue;
      }
      this.seen.add(key);
      changed = true;
    }
    if (galleryChanged) this.gallery = [...this.images.values()];
    if (changed) this.notify();
  }
}
