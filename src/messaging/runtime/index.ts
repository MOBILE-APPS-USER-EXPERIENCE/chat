// The only file under src/messaging/runtime that imports src/session, src/storage and
// src/messaging/apiAdapter: this is the composition root. Importing it has no side effects
// beyond constructing these two objects; `_layout.tsx` calls `syncRuntime.start()` explicitly.
import { session } from "../../session";
import { serverTimeZoneForUrl } from "../../session/serverTimeZone";
import { newId } from "../../storage";
import { accountStorage } from "../../storage/accountStorage";
import {
  createChatActionsApi,
  createSyncApi,
  isNetworkError,
} from "../apiAdapter";
import { ChatWriter } from "../chatWriter";
import { LocalDataService } from "../localData";
import { RequestGate } from "../requestGate";
import { AdminService } from "../adminService";
import { ProfileService } from "../profileService";
import { createForegroundSignal } from "./foregroundSignal";
import { StorageEvents } from "./storageEvents";
import { SyncScheduler } from "./syncScheduler";

export const storageEvents = new StorageEvents();
const requestGate = new RequestGate();

// A new gate token invalidates the backoff: the next request may run immediately. The runtime
// lives as long as the app, so the unsubscribe function is deliberately not kept.
// const unsubscribeAccessTokens = session.subscribeAccessTokens(() => requestGate.reset());
session.subscribeAccessTokens(() => requestGate.reset());

export const syncRuntime = new SyncScheduler({
  session,
  openAccountStorage: (accountId) => accountStorage.open(accountId),
  createSyncApi: (server) =>
    createSyncApi({
      timeZone: serverTimeZoneForUrl(server.url),
    }, requestGate),
  createChatActionsApi: () => createChatActionsApi(requestGate),
  isAccessBlocked: () => requestGate.isBlocked(),
  foreground: createForegroundSignal(),
  events: storageEvents,
  now: Date.now,
  isNetworkError,
  newId,
  onInvalidToken: () => {
    void session.logout();
  },
});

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
  sendEvent: (chatId, event, photoUri) =>
    syncRuntime.enqueueEvent(chatId, event, photoUri),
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
  fetchPhoto: (photoId) => syncRuntime.getPhoto(photoId),
  now: Date.now,
});
