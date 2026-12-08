import {
  ApiError,
  INVALID_RESPONSE_MESSAGE,
  NetworkError,
} from "../api/apiClient";
import { createChat, deleteChat, getChats, joinChat, leaveChat } from "../api/chatService";
import { invite, rejectInvite } from "../api/inviteService";
import {
  postMessage as apiPostMessage,
  getMessages,
  getPhoto,
} from "../api/messageService";
import { getProfiles } from "../api/userService";
import {
  AccessDeniedError,
  ChatActionRejectedError,
  ChatNotFoundError,
  InvalidTokenError,
} from "./errors";
import type { RequestGate } from "./requestGate";
import {
  toChatSnapshots,
  toProfileInputs,
  toRawMessageInputs,
} from "./mappers";
import type { ChatActionsApi, SyncApi } from "./ports";
import type { ServerTimeZone } from "./serverTime";

/** The only file in `src/messaging` that imports `src/api`. */

export type SyncApiOptions = {
  timeZone?: ServerTimeZone;
  /** Called with the number of invalid profile entries that were dropped from one response. */
  onProfilesDropped?: (count: number) => void;
};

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

function throughGate<T>(
  gate: RequestGate | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  return gate === undefined ? operation() : gate.run(operation);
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
    async getMessages(chatId, fromId) {
      const messages = await throughGate(gate, () =>
        translated(true, () =>
          getMessages({ fromid: fromId, chatid: chatId, useAdminKey: false }),
        ),
      );
      return toRawMessageInputs(messages, timeZone);
    },
    async getPhoto(photoId) {
      return throughGate(gate, () =>
        translated(true, () => getPhoto(photoId)),
      );
    },
    async postMessage(chatId, text, important, photo) {
      // `postmessage` is chat-scoped: an invalid/non-member chatid answers 458 (docs/openapi.yaml).
      await throughGate(gate, () =>
        translated(true, () =>
          apiPostMessage(photo
            ? { chatid: chatId, text, important, photo }
            : { chatid: chatId, text, important }),
        ),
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
