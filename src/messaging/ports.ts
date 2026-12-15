import type { AccountStorage } from "../storage/ports";
import type { OutgoingAttachments } from "./messageAttachments";
import type {
  ChatSnapshot,
  ProfileRow,
  RawMessageInput,
} from "../storage/types";

export type ProfileInput = Omit<ProfileRow, "fetchedAt" | "missingSince">;

export type BinaryResultLike = {
  blob: Blob;
  contentType: string | null;
  contentDisposition: string | null;
};

export interface SyncApi {
  getChats(): Promise<ChatSnapshot[]>;
  getProfiles(): Promise<ProfileInput[]>;
  getMessages(
    chatId: number, fromId: number, isCurrent?: () => boolean, beforeStart?: () => Promise<void>,
  ): Promise<RawMessageInput[]>;
  postMessage(chatId: number, text: string, important: boolean, attachments?: OutgoingAttachments | string): Promise<void>;
  getPhoto(photoId: string): Promise<BinaryResultLike>;
}

export type SyncConfig = {
  /** Minimum time between two getprofiles calls. */
  profilesIntervalMs: number;
  /** Minimum time between two existence checks of the same missing chat. */
  missingCheckIntervalMs: number;
  /** Minimum time between two polls of the same chat that is not open. */
  otherChatsIntervalMs: number;
};

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  profilesIntervalMs: 10 * 60_000,
  missingCheckIntervalMs: 10 * 60_000,
  otherChatsIntervalMs: 30_000,
};

export type SyncDeps = {
  api: SyncApi;
  storage: Pick<AccountStorage, "chats" | "profiles" | "messages">;
  now: () => number;
  /** False once the account this service belongs to is no longer the active one. */
  isCurrent: () => boolean;
  /** Keeps the service free of `src/api` imports (see `isNetworkError` in `apiAdapter.ts`). */
  isNetworkError: (error: unknown) => boolean;
  onInvalidToken?: () => void;
  config?: Partial<SyncConfig>;
  /** Existing chat actions API for system-chat join/create/delete reconciliation. */
  chatActions?: ChatActionsApi;
  /** Enqueues the joined event through the account outbox. */
  enqueueJoined?: (chatId: number) => Promise<void>;
};

export type PollResult =
  | { status: "skipped" } // unknown chat or not joined
  | { status: "ok"; inserted: number }
  | { status: "reset"; inserted: number } // content mismatch, local copy rebuilt
  | { status: "chat_not_found" } // 458: the local chat remains readable
  | { status: "aborted" }; // isCurrent() turned false, nothing was written

export type SyncErrorInfo = { chatId: number | null; message: string };

export type CycleDetails = {
  chats: "updated" | "unchanged" | "failed";
  profiles: "skipped" | "updated" | "conflict" | "failed";
  polled: { chatId: number; result: PollResult }[];
  gone: number[];
  errors: SyncErrorInfo[];
};

export type CycleResult =
  | ({ status: "ok" } & CycleDetails)
  | { status: "offline" }
  | { status: "access_denied" }
  | { status: "invalid_token" }
  | { status: "aborted" };

export type CycleOptions = { openChatId?: number };

export type ChatRefreshResult =
  | "updated"
  | "unchanged"
  | "failed"
  | "offline"
  | "access_denied"
  | "invalid_token"
  | "aborted";

export interface ChatActionsApi {
  createChat(
    name: string,
    isPublic: boolean,
    directChat: boolean,
  ): Promise<number>;
  invite(chatId: number, hash: string): Promise<void>;
  joinChat(chatId: number): Promise<void>;
  rejectInvite(chatId: number): Promise<void>;
  /** Deletes a chat the current user owns. Used to undo a creation whose header was lost. */
  deleteChat(chatId: number): Promise<void>;
  /**
   * Leaves a chat. The owner cannot leave (461) and chat 0 cannot be left (464); both pass
   * through unchanged so the caller can explain them.
   */
  leaveChat(chatId: number): Promise<void>;
  /** Posts one already-built text (a strict chat's `left` event) into a chat. */
  postText(chatId: number, text: string): Promise<void>;
}
