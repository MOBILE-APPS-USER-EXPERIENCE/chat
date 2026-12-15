// The only file under src/messaging/runtime that imports src/session, src/storage and
// src/messaging/apiAdapter: this is the composition root. Importing it has no side effects
// beyond constructing these two objects; `_layout.tsx` calls `syncRuntime.start()` explicitly.
import { session } from "../../session";
import { serverTimeZoneForUrl } from "../../session/serverTimeZone";
import { newId } from "../../storage";
import { accountStorage } from "../../storage/accountStorage";
import {
  createChatActionsApi,
  createSharedImageApi,
  createSyncApi,
  createQrLobbyApi,
  fetchMessageAttachment,
  isNetworkError,
} from "../apiAdapter";
import { ChatWriter } from "../chatWriter";
import { canSetGroupImage } from "../groupChatImage";
import { LocalDataService } from "../localData";
import { SharedImages } from "../sharedImages";
import { RequestGate } from "../requestGate";
import { AdminService } from "../adminService";
import { ProfileService } from "../profileService";
import { PhotoCache, photoForSaving } from "../photoCache";
import { attachmentBytes } from "../../storage/attachmentCache";
import { MAX_PHOTO_BYTES } from "../messageAttachments";
import { createForegroundSignal } from "./foregroundSignal";
import { StorageEvents } from "./storageEvents";
import { SyncScheduler } from "./syncScheduler";
import type { AttachmentKind } from "../../envelope";

export const storageEvents = new StorageEvents();
const requestGate = new RequestGate();
const qrLobbyApi = createQrLobbyApi(requestGate);

// A new gate token invalidates the backoff: the next request may run immediately. The runtime
// lives as long as the app, so the unsubscribe function is deliberately not kept.
// const unsubscribeAccessTokens = session.subscribeAccessTokens(() => requestGate.reset());
session.subscribeAccessTokens(() => requestGate.reset());

let activePictures: { accountId: string; hash?: string; pictures: SharedImages; cache: PhotoCache } | undefined;

function updateProfilePictures(): void {
  const state = session.getState();
  if (state.status !== "signed_in") {
    if (!activePictures) return;
    activePictures = undefined;
  } else {
    const { account } = state;
    if (account.id === activePictures?.accountId && account.userHash === activePictures?.hash) return;
    const isCurrent = () => activePictures?.pictures === pictures;
    const api = createSharedImageApi(requestGate, isCurrent);
    const cache = new PhotoCache({
      getRepository: () => isCurrent() ? syncRuntime.getAccountStorage(account.id)?.attachments ?? null : null,
      fetchPhoto: api.fetchPhoto,
      isCurrent,
      now: Date.now,
    });
    const pictures: SharedImages = new SharedImages(
      {
        ...api,
        download: async (photoId) => {
          const photo = await cache.get(photoId);
          if (photo.contentType?.split(";")[0]?.trim().toLowerCase() !== "image/png" ||
            attachmentBytes(photo.base64) > MAX_PHOTO_BYTES) {
            throw new Error("Das Bild konnte nicht gelesen werden.");
          }
          return `data:image/png;base64,${photo.base64}`;
        },
      },
      account.userHash,
      newId,
      () => {
        if (activePictures?.pictures === pictures) storageEvents.emitSharedImages();
      },
      {
        getRepository: () => isCurrent() ? syncRuntime.getAccountStorage(account.id)?.mainChatMedia ?? null : null,
        isCurrent,
        now: Date.now,
      },
    );
    activePictures = { accountId: account.id, hash: account.userHash, pictures, cache };
  }
  storageEvents.emitSharedImages();
}

session.subscribe(updateProfilePictures);
updateProfilePictures();

export function getSharedImages(accountId: string): SharedImages | undefined {
  return activePictures?.accountId === accountId ? activePictures.pictures : undefined;
}

export const syncRuntime = new SyncScheduler({
  session,
  openAccountStorage: (accountId) => accountStorage.open(accountId),
  createSyncApi: (server) => {
    const active = activePictures;
    return createSyncApi({
      timeZone: serverTimeZoneForUrl(server.url),
      isCurrent: () => active !== undefined && activePictures === active,
    }, requestGate);
  },
  createChatActionsApi: () => createChatActionsApi(requestGate),
  refreshSharedImages: async () => { await activePictures?.pictures.refresh(); },
  isAccessBlocked: () => requestGate.isBlocked(),
  foreground: createForegroundSignal(),
  events: storageEvents,
  now: Date.now,
  isNetworkError,
  newId,
  onInvalidToken: () => {
    void session.logout();
  },
  cleanupQrLobbies: () => cleanupQrLobbies(),
});

export async function publishGroupChatImage(chatId: number, photo: string): Promise<void> {
  const state = session.getState();
  const current = activePictures;
  const storage = syncRuntime.getAccountStorage();
  if (state.status !== "signed_in" || current?.accountId !== state.account.id || !storage) {
    throw new Error("Der Gruppenchat ist noch nicht verfügbar.");
  }
  const chat = await storage.chats.get(chatId);
  if (activePictures !== current || !canSetGroupImage(chat, state.account.userid)) {
    throw new Error("Nur der Chat-Ersteller kann das Gruppenbild ändern.");
  }
  await current.pictures.publishChatImage(chatId, photo);
  if (activePictures === current) await syncRuntime.pollNow(chatId);
}

export function downloadMessageAttachment(accountId: string, kind: AttachmentKind, id: string) {
  const active = activePictures;
  if (!active || active.accountId !== accountId) throw new Error("Die aktive Anmeldung hat sich geändert.");
  return fetchMessageAttachment(requestGate, () => activePictures === active, kind, id);
}

export async function downloadMessagePhoto(accountId: string, id: string) {
  const active = activePictures;
  if (!active || active.accountId !== accountId) throw new Error("Die aktive Anmeldung hat sich geändert.");
  return photoForSaving(active.cache, id, isNetworkError);
}

let activeQrLobbyId: number | null = null;

export function setActiveQrLobbyId(chatId: number | null): void {
  activeQrLobbyId = chatId;
}

export function runSharedQrRequest<T>(run: () => Promise<T>): Promise<T> {
  return requestGate.run(run);
}

export async function createQrLobby(): Promise<number> {
  return qrLobbyApi.createLobby();
}

export async function deleteQrLobby(chatId: number): Promise<void> {
  await qrLobbyApi.deleteLobby(chatId);
  if (activeQrLobbyId === chatId) activeQrLobbyId = null;
}

export async function joinQrLobby(chatId: number): Promise<void> {
  await qrLobbyApi.joinLobby(chatId);
}

export async function getQrLobbyMessages(chatId: number, fromId: number) {
  return qrLobbyApi.getMessages(chatId, fromId);
}

export async function postQrLobbyEvent(chatId: number, text: string): Promise<void> {
  await qrLobbyApi.postMessage(chatId, text);
}

export async function getQrInvites() {
  return qrLobbyApi.getInvites();
}

export async function cleanupQrLobbies(): Promise<void> {
  const chats = await qrLobbyApi.getRawChats();
  for (const chat of chats) {
    if (chat.role !== "owner" || !chat.chatname.startsWith("ccqr-lobby") || chat.chatid === activeQrLobbyId) continue;
    await qrLobbyApi.deleteLobby(chat.chatid);
  }
}

export async function getQrChatServerStatus(chatId: number): Promise<"member" | "not-member" | "unknown"> {
  try {
    const chats = await qrLobbyApi.getRawChats();
    const chat = chats.find((item) => item.chatid === chatId);
    if (!chat) return "not-member";
    return chat.joined && (chat.role === "owner" || chat.role === "member" || chat.role === "admin")
      ? "member"
      : "not-member";
  } catch {
    return "unknown";
  }
}

export { SyncScheduler } from "./syncScheduler";
export type {
  SyncRuntimeStatus,
  SyncRuntimeStatusValue
} from "./syncScheduler";

/**
 * Writes the client-side data of ADR-006 (account settings).
 * Storage and the self userid are read lazily, so the instance is safe to construct before the
 * session is restored.
 */
export const localData = new LocalDataService({
  getStorage: () => syncRuntime.getAccountStorage(),
  getSelfUserid: () => {
    const state = session.getState();
    return state.status === "signed_in" ? state.account.userid : null;
  },
  now: Date.now,
  events: storageEvents,
});

/**
 * Routes every chat write to the right path (ADR-007 section 3): envelope events through the
 * outbox in a strict chat, the plain-text and local-only paths in a foreign chat. Storage is read
 * lazily, so the instance is safe to construct before the session is restored.
 */
export const chatWriter = new ChatWriter({
  getStorage: () => syncRuntime.getAccountStorage(),
  sendEvent: (chatId, event, attachments) => syncRuntime.enqueueEvent(chatId, event, attachments),
  updatePending: (chatId, clientMessageId, text) =>
    syncRuntime.updatePendingMessage(chatId, clientMessageId, text),
});

export const adminService = new AdminService({
  getStorage: () => syncRuntime.getAccountStorage(),
  getSelfUserid: () => {
    const state = session.getState();
    return state.status === "signed_in" ? state.account.userid : null;
  },
  chatWriter,
});

export const profileService = new ProfileService({
  getStorage: () => syncRuntime.getAccountStorage(),
  getSelfUserid: () => {
    const state = session.getState();
    return state.status === "signed_in" ? state.account.userid : null;
  },
  chatWriter,
  getPhoto: (photoId) => {
    if (!activePictures) throw new Error("Die aktive Anmeldung hat sich geändert.");
    return activePictures.cache.get(photoId);
  },
});
