import { ApiError, NetworkError } from "../api/apiClient";
import { createChat, deleteChat, getChats, joinChat, leaveChat } from "../api/chatService";
import { invite, rejectInvite } from "../api/inviteService";
import {
  postMessage as apiPostMessage,
  getMessages,
} from "../api/messageService";
import { getProfiles } from "../api/userService";
import { ChatActionRejectedError, ChatNotFoundError, InvalidTokenError } from "./errors";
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
      if (error.code === 456) throw new InvalidTokenError();
      if (error.code === 458 && chatScoped) throw new ChatNotFoundError();
    }
    throw error;
  }
}

export function createSyncApi(
  options: SyncApiOptions = { timeZone: "UTC" },
): SyncApi {
  const timeZone = options.timeZone ?? "UTC";
  // `useAdminKey` is always false: sync must never fetch admin-visible data.
  return {
    async getChats() {
      const chats = await translated(false, () => getChats(false));
      return toChatSnapshots(chats);
    },
    async getProfiles() {
      const users = await translated(false, () => getProfiles(false));
      const { profiles, dropped } = toProfileInputs(users);
      if (dropped > 0) options.onProfilesDropped?.(dropped);
      return profiles;
    },
    async getMessages(chatId, fromId) {
      const messages = await translated(true, () =>
        getMessages({ fromid: fromId, chatid: chatId, useAdminKey: false }),
      );
      return toRawMessageInputs(messages, timeZone);
    },
    async postMessage(chatId, text, important) {
      // `postmessage` is chat-scoped: an invalid/non-member chatid answers 458 (docs/openapi.yaml).
      await translated(true, () =>
        apiPostMessage({ chatid: chatId, text, important }),
      );
    },
  };
}

export function createChatActionsApi(): ChatActionsApi {
  return {
    async createChat(name, isPublic, directChat) {
      return translated(false, () =>
        createChat({
          chatname: name,
          ispublic: isPublic,
          directchat: directChat,
        }),
      );
    },
    async invite(chatId, hash) {
      await translated(false, () => invite(chatId, hash, false));
    },
    async joinChat(chatId) {
      try {
        await joinChat(chatId);
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === 456) throw new InvalidTokenError();
          if (error.code === 458) throw new ChatActionRejectedError();
        }
        throw error;
      }
    },
    async rejectInvite(chatId) {
      try {
        await rejectInvite(chatId);
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === 456) throw new InvalidTokenError();
          if (error.code === 458) throw new ChatActionRejectedError();
        }
        throw error;
      }
    },
    async leaveChat(chatId) {
      await translated(false, () => leaveChat(chatId));
    },
    async deleteChat(chatId) {
      // Never the admin key: only owners delete their own chats in this app.
      await translated(false, () => deleteChat(chatId, false));
    },
  };
}
