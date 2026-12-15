import { chatHeaderOf } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { ChatWriter } from "./chatWriter";

export type ProfileMetadataKey = "status" | "bio";
export type ProfileMetadata = {
  status?: string;
  bio?: string;
  avatarPhotoId?: string | null;
};

export type ProfileServiceDeps = {
  getStorage: () => AccountStorage | null;
  getSelfUserid: () => string | null;
  chatWriter: ChatWriter;
  getPhoto: (photoId: string) => Promise<{ base64: string; contentType: string | null }>;
};

function stripDataUri(base64: string): string {
  const comma = base64.indexOf(",");
  return comma >= 0 ? base64.slice(comma + 1) : base64;
}

function decodeBase64(base64: string): Uint8Array {
  const normalized = base64.replace(/\s/g, "");
  const binary = globalThis.atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function isSquarePng(base64: string): boolean {
  const bytes = decodeBase64(stripDataUri(base64));
  if (bytes.byteLength > 5 * 1024 * 1024) return false;
  if (bytes.byteLength < 24) return false;
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((value, index) => bytes[index] === value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && width === height;
}

export class ProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  private async profilesChat(): Promise<number | null> {
    const storage = this.deps.getStorage();
    if (!storage) return null;
    const chats = await storage.chats.list();
    const candidates = chats.filter((chat) =>
      chatHeaderOf(chat)?.kind === "system" &&
      chatHeaderOf(chat)?.purpose === "profiles",
    );
    candidates.sort((left, right) => left.id - right.id);
    return candidates[0]?.id ?? null;
  }

  async setOwnMetadata(key: ProfileMetadataKey, value: string): Promise<void> {
    if (key !== "status" && key !== "bio") throw new Error("Unknown profile key");
    const limit = key === "status" ? 80 : 500;
    if (value.length > limit) throw new Error(`Profile ${key} is too long`);
    const chatId = await this.profilesChat();
    if (chatId === null) throw new Error("Profiles system chat is unavailable");
    await this.deps.chatWriter.setProfileMetadata(chatId, key, value);
  }

  async setOwnAvatar(image: string): Promise<void> {
    if (!/^data:image\/png;base64,/i.test(image) && !/^[A-Za-z0-9+/=\r\n]+$/.test(image)) {
      throw new Error("Avatar must be a base64 PNG");
    }
    if (!isSquarePng(image)) {
      throw new Error("Avatar must be a square PNG of at most 5 MB");
    }
    const chatId = await this.profilesChat();
    if (chatId === null) throw new Error("Profiles system chat is unavailable");
    await this.deps.chatWriter.setOwnAvatar(chatId, stripDataUri(image));
  }

  async removeOwnAvatar(): Promise<void> {
    const chatId = await this.profilesChat();
    if (chatId === null) throw new Error("Profiles system chat is unavailable");
    await this.deps.chatWriter.removeOwnAvatar(chatId);
  }

  async getOwnMetadata(): Promise<ProfileMetadata | null> {
    const userid = this.deps.getSelfUserid();
    return userid ? this.getMetadata(userid) : null;
  }

  async getMetadata(userid: string): Promise<ProfileMetadata | null> {
    const chatId = await this.profilesChat();
    const storage = this.deps.getStorage();
    if (chatId === null || !storage) return null;
    const rows = await storage.userMetadata.listByChat(chatId);
    const metadata: ProfileMetadata = {};
    let found = false;
    for (const row of rows) {
      if (row.userid.toLowerCase() !== userid.toLowerCase()) continue;
      found = true;
      if (row.key === "status" || row.key === "bio") metadata[row.key] = row.value;
      if (row.key === "avatar") metadata.avatarPhotoId = row.value;
    }
    return found ? metadata : null;
  }

  async getMetadataFor(userids: readonly string[]): Promise<Record<string, ProfileMetadata | null>> {
    const result: Record<string, ProfileMetadata | null> = {};
    await Promise.all(userids.map(async (userid) => {
      result[userid] = await this.getMetadata(userid);
    }));
    return result;
  }

  async getPhoto(photoId: string): Promise<{ base64: string; contentType: string | null } | null> {
    const storage = this.deps.getStorage();
    if (!storage) return null;
    return this.deps.getPhoto(photoId);
  }
}
