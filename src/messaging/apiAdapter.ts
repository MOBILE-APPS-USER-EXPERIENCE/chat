import {
  ApiError,
  INVALID_RESPONSE_MESSAGE,
  NetworkError,
} from "../api/apiClient";
import { createChat, deleteChat, getChats, joinChat, leaveChat } from "../api/chatService";
import { getInvites, invite, rejectInvite } from "../api/inviteService";
import {
  postMessage as apiPostMessage,
  getMessages,
  getPhoto,
  getFile,
} from "../api/messageService";
import { getProfiles } from "../api/userService";
import {
  AccessDeniedError,
  ChatActionRejectedError,
  ChatNotFoundError,
  InvalidTokenError,
  PollCancelledError,
} from "./errors";
import type { RequestGate } from "./requestGate";
import {
  toChatSnapshots,
  toProfileInputs,
  toRawMessageInputs,
} from "./mappers";
import type { ChatActionsApi, SyncApi } from "./ports";
import type { ServerTimeZone } from "./serverTime";
import { MAIN_CHAT_ID, type SharedImageApi } from "./sharedImages";
import type { AttachmentKind } from "../envelope";
import { MAX_FILE_BYTES, MAX_PHOTO_BYTES } from "./messageAttachments";

/** The only file in `src/messaging` that imports `src/api`. */

export type SyncApiOptions = {
  timeZone?: ServerTimeZone;
  isCurrent?: () => boolean;
  /** Called with the number of invalid profile entries that were dropped from one response. */
  onProfilesDropped?: (count: number) => void;
};

export async function fetchMessageAttachment(
  gate: RequestGate, isCurrent: () => boolean, kind: AttachmentKind, id: string,
): Promise<{ blob: Blob; contentType: string | null }> {
  const { blob, contentType } = await gate.run(() => {
    if (!isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
    return translated(false, () => kind === "photo" ? getPhoto(id) : getFile(id));
  });
  if (!isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
  if (blob.size > (kind === "photo" ? MAX_PHOTO_BYTES : MAX_FILE_BYTES)) {
    throw new Error("Der Anhang ist zu groß.");
  }
  return { blob, contentType };
}

/** For `SyncDeps.isNetworkError`. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof NetworkError;
}

/** 456 everywhere, 458 only where it means "chat does not exist". Everything else passes through. */
async function translated<T>(
  chatScoped: boolean,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 403 && error.message === INVALID_RESPONSE_MESSAGE)
        throw new AccessDeniedError();
      if (error.code === 456) throw new InvalidTokenError();
      if (error.code === 458 && chatScoped) throw new ChatNotFoundError();
    }
    throw error;
  }
}

async function throughGate<T>(
  gate: RequestGate | undefined,
  operation: () => Promise<T>,
  beforeStart?: () => Promise<void>,
): Promise<T> {
  if (gate !== undefined) return gate.run(operation, beforeStart);
  await beforeStart?.();
  return operation();
}

export function createSharedImageApi(gate: RequestGate, isCurrent: () => boolean): SharedImageApi {
  function run<T>(chatScoped: boolean, operation: () => Promise<T>): Promise<T> {
    return gate.run(() => {
      if (!isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
      return translated(chatScoped, operation);
    });
  }

  return {
    async read(fromId) {
      const rows = await run(true, () =>
        getMessages({ chatid: MAIN_CHAT_ID, fromid: fromId, useAdminKey: false }),
      );
      return toRawMessageInputs(rows, "UTC");
    },
    publish(text, photo, chatId = MAIN_CHAT_ID) {
      return run(true, () => apiPostMessage({ chatid: chatId, text, photo }));
    },
    async download(photoId) {
      const { blob, contentType } = await run(false, () => getPhoto(photoId));
      if (contentType?.split(";")[0]?.trim().toLowerCase() !== "image/png" || blob.size > 1024 * 1024) {
        throw new Error("Das Bild konnte nicht gelesen werden.");
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Das Bild konnte nicht gelesen werden."));
        reader.onload = () => {
          if (typeof reader.result === "string" && reader.result.startsWith("data:image/png;base64,")) {
            resolve(reader.result);
          } else {
            reject(new Error("Das Bild konnte nicht gelesen werden."));
          }
        };
        reader.readAsDataURL(blob);
      });
    },
  };
}

export function createSyncApi(
  options: SyncApiOptions = { timeZone: "UTC" },
  gate?: RequestGate,
): SyncApi {
  // Unknown servers are UTC, see `serverTimeZoneForUrl` in src/session/serverTimeZone.ts.
  const timeZone = options.timeZone ?? "UTC";
  // `useAdminKey` is always false: sync must never fetch admin-visible data.
  return {
    async getChats() {
      const chats = await throughGate(gate, () =>
        translated(false, () => getChats(false)),
      );
      return toChatSnapshots(chats);
    },
    async getProfiles() {
      const users = await throughGate(gate, () =>
        translated(false, () => getProfiles(false)),
      );
      const { profiles, dropped } = toProfileInputs(users);
      if (dropped > 0) options.onProfilesDropped?.(dropped);
      return profiles;
    },
    async getMessages(chatId, fromId, isCurrent, beforeStart) {
      const prepare = async () => {
        if (isCurrent && !isCurrent()) throw new PollCancelledError();
        await beforeStart?.();
        if (isCurrent && !isCurrent()) throw new PollCancelledError();
      };
      const request = () => translated(true, () =>
        getMessages({ fromid: fromId, chatid: chatId, useAdminKey: false }));
      const messages = await throughGate(gate, request, prepare);
      return toRawMessageInputs(messages, timeZone);
    },
    async getPhoto(photoId) {
      return throughGate(gate, () =>
        translated(true, () => getPhoto(photoId)),
      );
    },
    async postMessage(chatId, text, important, attachments) {
      // `postmessage` is chat-scoped: an invalid/non-member chatid answers 458 (docs/openapi.yaml).
      await throughGate(gate, () =>
        translated(true, () => {
          if (options.isCurrent && !options.isCurrent()) throw new Error("Die aktive Anmeldung hat sich geändert.");
          return apiPostMessage(typeof attachments === "string"
            ? { chatid: chatId, text, important, photo: attachments }
            : { chatid: chatId, text, important, ...attachments });
        }),
      );
    },
  };
}

export function createChatActionsApi(gate?: RequestGate): ChatActionsApi {
  return {
    async createChat(name, isPublic, directChat) {
      return throughGate(gate, () =>
        translated(false, () =>
          createChat({
            chatname: name,
            ispublic: isPublic,
            directchat: directChat,
          }),
        ),
      );
    },
    async invite(chatId, hash) {
      await throughGate(gate, () =>
        translated(false, () => invite(chatId, hash, false)),
      );
    },
    async joinChat(chatId) {
      await throughGate(gate, async () => {
        try {
          await joinChat(chatId);
        } catch (error) {
          if (error instanceof ApiError) {
            if (error.code === 403 && error.message === INVALID_RESPONSE_MESSAGE)
              throw new AccessDeniedError();
            if (error.code === 456) throw new InvalidTokenError();
            if (error.code === 458) throw new ChatActionRejectedError();
          }
          throw error;
        }
      });
    },
    async rejectInvite(chatId) {
      await throughGate(gate, async () => {
        try {
          await rejectInvite(chatId);
        } catch (error) {
          if (error instanceof ApiError) {
            if (error.code === 403 && error.message === INVALID_RESPONSE_MESSAGE)
              throw new AccessDeniedError();
            if (error.code === 456) throw new InvalidTokenError();
            if (error.code === 458) throw new ChatActionRejectedError();
          }
          throw error;
        }
      });
    },
    async deleteChat(chatId) {
      // `useAdminKey` is always false: deleting an own chat must never need the admin key.
      await throughGate(gate, () =>
        translated(false, () => deleteChat(chatId, false)),
      );
    },
    async leaveChat(chatId) {
      // 461 (owner or not a member) and 464 (chat 0) pass through: the caller explains them.
      await throughGate(gate, () =>
        translated(false, () => leaveChat(chatId)),
      );
    },
    async postText(chatId, text) {
      // `postmessage` is chat-scoped: an invalid/non-member chatid answers 458 (docs/openapi.yaml).
      await throughGate(gate, () =>
        translated(true, () => apiPostMessage({ chatid: chatId, text })),
      );
    },
  };
}

export function createQrLobbyApi(gate: RequestGate) {
  return {
    createLobby: () => throughGate(gate, () =>
      createChat({ chatname: "ccqr-lobby", ispublic: true, directchat: false })),
    deleteLobby: (chatId: number) => throughGate(gate, () => deleteChat(chatId, false)),
    joinLobby: (chatId: number) => throughGate(gate, () => joinChat(chatId)),
    getMessages: (chatId: number, fromId: number) => throughGate(gate, () =>
      getMessages({ chatid: chatId, fromid: fromId, useAdminKey: false })),
    postMessage: (chatId: number, text: string) => throughGate(gate, () =>
      apiPostMessage({ chatid: chatId, text })),
    getInvites: () => throughGate(gate, () => getInvites()),
    getRawChats: () => throughGate(gate, () => getChats(false)),
  };
}
