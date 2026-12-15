import type { AccountSettingKey, ChatSettingKey } from "./settingsRegistry";
import type {
  AttachmentRow,
  AccountEntry,
  ChatProjectionRow,
  ChatRow,
  ChatSettingRow,
  ChatSnapshot,
  MemberRole,
  MainChatMediaEvent,
  MessageReactionRow,
  MessageTagRow,
  OutboxInput,
  OutboxRow,
  ProfileRow,
  ProjectedReactionInput,
  ProjectedTagInput,
  ProjectedSystemAdminInput,
  ProjectedSystemSettingInput,
  ProjectedUserMetadataInput,
  RawMessage,
  RawMessageInput,
  ServerEntry,
  SettingRow,
  SystemAdminRow,
  SystemSettingRow,
  UserMetadataRow,
} from "./types";

export interface SecretStore {
  /** Reads a secret, or returns null when it is absent. */
  get(key: string): Promise<string | null>;
  /** Stores a secret under the key. */
  set(key: string, value: string): Promise<void>;
  /** Removes a secret; absence is not an error. */
  delete(key: string): Promise<void>;
}

export const SecretKeys = {
  token: (accountId: string) => `token.${accountId}`,
  adminKey: (accountId: string) => `adminKey.${accountId}`,
  /** The gate token of a server. It belongs to the server, not to an account. */
  accessToken: (serverId: string) => `accessToken.${serverId}`,
};

export interface KeyValueStore {
  /** Reads and parses JSON, or returns null when it is absent. */
  getJson<T>(key: string): Promise<T | null>;
  /** Serializes and stores a JSON value under the key. */
  setJson<T>(key: string, value: T): Promise<void>;
  /** Removes a value; absence is not an error. */
  remove(key: string): Promise<void>;
}

export class AccountExistsError extends Error { }
export class ServerExistsError extends Error { }

/** Minimal async string storage. AsyncStorage satisfies this structurally. */
export interface AsyncStringBackend {
  /** Reads the raw string stored under the key, or null when it is absent. */
  getItem(key: string): Promise<string | null>;
  /** Writes the raw string under the key, replacing any previous value. */
  setItem(key: string, value: string): Promise<void>;
  /** Removes the key; absence is not an error. */
  removeItem(key: string): Promise<void>;
}

/** Thrown when a stored value is not valid JSON. The message contains the key, never the value. */
export class KeyValueParseError extends Error { }

/** Thrown when the stored registry document has an invalid shape. */
export class RegistryCorruptError extends Error { }

/** Thrown when the stored registry document has an unknown version. */
export class RegistryVersionError extends Error { }

export interface RegistryRepository {
  /** Returns all registered servers. */
  listServers(): Promise<ServerEntry[]>;
  /** Adds a server with a normalized URL, rejecting duplicate URLs. */
  addServer(name: string, url: string): Promise<ServerEntry>;
  /** Returns all registered accounts. */
  listAccounts(): Promise<AccountEntry[]>;
  /** Finds an account by server and case-insensitive userid. */
  findAccount(serverId: string, userid: string): Promise<AccountEntry | null>;
  /** Creates an active account, rejecting duplicate server/userid pairs. */
  createAccount(
    input: Omit<AccountEntry, "id" | "createdAt" | "status">,
  ): Promise<AccountEntry>;
  /** Updates mutable account fields and rejects unknown account ids. */
  updateAccount(
    id: string,
    patch: Partial<Omit<AccountEntry, "id" | "serverId" | "userid">>,
  ): Promise<void>;
  /** Removes an account and clears it when it is the active account. */
  removeAccount(id: string): Promise<void>;
  /** Returns the selected active account id, if any. */
  getActiveAccountId(): Promise<string | null>;
  /** Selects an existing account, or clears the selection with null. */
  setActiveAccountId(id: string | null): Promise<void>;
}

export interface ChatRepository {
  /** Lists chats, optionally filtering by joined status, ordered by id ascending. */
  list(filter?: { joined?: boolean }): Promise<ChatRow[]>;
  /** Gets a chat by id, or null when it is unknown. */
  get(id: number): Promise<ChatRow | null>;
  /** Lists the current members of a chat. */
  listMembers(chatId: number): Promise<{ userid: string; role: MemberRole }[]>;
  /** Atomically applies a snapshot without deleting omitted chats. */
  applySnapshot(chats: ChatSnapshot[], now: number): Promise<void>;
  /** Marks a known chat gone once; returns true only when this call changed it. */
  markGone(chatId: number, now: number): Promise<boolean>;
  /** Deletes a chat and all chat-scoped rows, or does nothing when unknown. */
  purge(chatId: number): Promise<void>;
}

export interface ProfileRepository {
  /** Lists all known profiles, ordered by userid. */
  list(): Promise<ProfileRow[]>;
  /** Gets a profile by userid, or null when it is unknown. */
  get(userid: string): Promise<ProfileRow | null>;
  /** Gets a profile by its unique hash, or null when it is unknown. */
  getByHash(hash: string): Promise<ProfileRow | null>;
  /** Upserts present profiles and marks omitted profiles missing without deleting. */
  applyDirectory(
    profiles: Omit<ProfileRow, "fetchedAt" | "missingSince">[],
    now: number,
  ): Promise<void>;
}

export interface MessageRepository {
  /** Gets a message by chat and server id, or null when it is unknown. */
  get(chatId: number, id: number): Promise<RawMessage | null>;
  /**
   * Lists every stored message of a chat, ascending by server id. Returns copies and an empty
   * list for an unknown chat. Strict chats need the whole log for the projection (ADR-007).
   */
  listAll(chatId: number): Promise<RawMessage[]>;
  /** Lists an author's photo messages in one chat, in ascending server-id order. */
  listPhotoMessages(chatId: number, userid: string): Promise<RawMessage[]>;
  /** Lists messages newest first by server id, optionally before an exclusive id. */
  listPage(
    chatId: number,
    opts: { beforeId?: number; limit: number },
  ): Promise<RawMessage[]>;
  /** Counts messages with a server id greater than the supplied id. */
  countAfter(chatId: number, afterId: number): Promise<number>;
  /**
   * Atomically inserts new messages and advances the chat polling cursor. Duplicate ids are
   * ignored (first wins) and the cursor never moves backwards.
   */
  appendBatch(
    chatId: number,
    msgs: RawMessageInput[],
    now: number,
  ): Promise<{ inserted: number; polledUpTo: number }>;
  /** Deletes all messages in a chat and resets its polling cursor. */
  resetChat(chatId: number): Promise<void>;
}

export interface OutboxRepository {
  /** Lists all outbox rows for a chat, oldest first. */
  listByChat(chatId: number): Promise<OutboxRow[]>;
  /** Lists rows due to be sent now (pending, or failed with nextRetryAt <= now), oldest first, across all chats. */
  listDue(now: number): Promise<OutboxRow[]>;
  /** Lists chat ids that have a sending row or a failed row with nextRetryAt in the future. */
  listBlockedChatIds(now: number): Promise<number[]>;
  /** Creates a pending row. Throws if the chat does not exist; changes nothing on failure. */
  enqueue(
    input: OutboxInput,
    clientMessageId: string,
    now: number,
  ): Promise<OutboxRow>;
  /**
   * Transitions pending or failed -> sending.
   * Returns true only when this call performed the transition; false for unknown or already-sending rows.
   */
  markSending(clientMessageId: string): Promise<boolean>;
  /** Transitions sending -> failed with the given message and next retry time. Unknown id: no-op. */
  markFailed(
    clientMessageId: string,
    error: string,
    nextRetryAt: number,
  ): Promise<void>;
  /** Deletes a row (used after a successful send). Unknown id: no-op. */
  remove(clientMessageId: string): Promise<void>;
  /** Removes a row only when it is not currently sending; returns the removed row, or null. */
  discard(clientMessageId: string): Promise<OutboxRow | null>;
  /** Changes the text of a row that is not currently sending; returns the updated row, or null. */
  updateText(clientMessageId: string, text: string): Promise<OutboxRow | null>;
  /** Resets every 'sending' row back to 'pending' (recovers from a crash mid-send). */
  resetStuckSending(): Promise<void>;
}

export interface AccountSettingsRepository {
  /** Reads a stored value, or null when the key is absent. */
  get(key: AccountSettingKey): Promise<SettingRow | null>;
  /** Stores a JSON string under the key, replacing any previous value and timestamp. */
  set(key: AccountSettingKey, value: string, now: number): Promise<void>;
  /** Removes the key; absence is not an error. */
  remove(key: AccountSettingKey): Promise<void>;
}

export interface ChatSettingsRepository {
  /** Reads a chat-scoped value, or null when the key is absent for that chat. */
  get(chatId: number, key: ChatSettingKey): Promise<SettingRow | null>;
  /** Stores a value for a known chat. Throws for an unknown chat and changes nothing. */
  set(chatId: number, key: ChatSettingKey, value: string, now: number): Promise<void>;
  /** Removes the key of a chat; absence is not an error. */
  remove(chatId: number, key: ChatSettingKey): Promise<void>;
  /** Lists every stored setting of a chat, ordered by key. */
  listByChat(chatId: number): Promise<ChatSettingRow[]>;
}

export interface MessageTagRepository {
  /** Lists the active tags of a chat, ordered by target, then tag key. */
  listByChat(chatId: number): Promise<MessageTagRow[]>;
  /** Lists the active tags of all chats (account-wide search), same ordering. */
  listAll(): Promise<MessageTagRow[]>;
  /**
   * Replaces every tag row of the chat with the given rows in one transaction. Throws for an
   * unknown chat when there are rows to insert; a rejected batch leaves the previous rows.
   */
  replaceProjected(
    chatId: number,
    rows: readonly ProjectedTagInput[],
    now: number,
  ): Promise<void>;
}

export interface MessageReactionRepository {
  /** Lists the active reactions of a chat, ordered by target, userid, emoji. */
  listByChat(chatId: number): Promise<MessageReactionRow[]>;
  /** Lists the active reactions of all chats, same ordering. */
  listAll(): Promise<MessageReactionRow[]>;
  /** Replaces every reaction row of the chat in one transaction (same rules as the tags). */
  replaceProjected(
    chatId: number,
    rows: readonly ProjectedReactionInput[],
    now: number,
  ): Promise<void>;
}

export interface ChatProjectionRepository {
  /** Gets the projection state of a chat, or null when the chat was never projected. */
  get(chatId: number): Promise<ChatProjectionRow | null>;
  /**
   * Inserts or replaces the projection state of one chat. Throws for an unknown chat and changes
   * nothing. The caller writes this row last, so a crash leaves a stale row and forces a rebuild.
   */
  upsert(row: ChatProjectionRow): Promise<void>;
  /** Replaces every projected chat table atomically; writes the state row last. */
  replaceAll(chatId: number, data: import("./types").ProjectedChatDataInput, now: number): Promise<void>;
  /** Lists the projection state of every chat, ordered by chat id. */
  listAll(): Promise<ChatProjectionRow[]>;
}

export interface SystemAdminRepository {
  listByChat(chatId: number): Promise<SystemAdminRow[]>;
  listAll(): Promise<SystemAdminRow[]>;
  replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemAdminInput[],
    now: number,
  ): Promise<void>;
}

export interface SystemSettingRepository {
  listByChat(chatId: number): Promise<SystemSettingRow[]>;
  listAll(): Promise<SystemSettingRow[]>;
  replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemSettingInput[],
    now: number,
  ): Promise<void>;
}

export interface UserMetadataRepository {
  listByChat(chatId: number): Promise<UserMetadataRow[]>;
  listAll(): Promise<UserMetadataRow[]>;
  replaceProjected(
    chatId: number,
    rows: readonly ProjectedUserMetadataInput[],
    now: number,
  ): Promise<void>;
}

export interface AttachmentRepository {
  /** Reads a photo and records access using the caller's clock. */
  get(photoId: string, now: number): Promise<AttachmentRow | null>;
  /** Records access at most once per minute without loading image bytes. */
  touch(photoId: string, now: number): Promise<void>;
  /** Stores a photo and evicts least-recently-used photos to stay within the budget. */
  upsert(row: AttachmentRow): Promise<void>;
  remove(photoId: string): Promise<void>;
}

export interface MainChatMediaRepository {
  list(): Promise<MainChatMediaEvent[]>;
  append(rows: readonly MainChatMediaEvent[], now: number): Promise<void>;
}

export interface AccountStorage {
  /** Provides the chat repository for this account. */
  chats: ChatRepository;
  /** Provides the profile repository for this account. */
  profiles: ProfileRepository;
  /** Provides the message repository for this account. */
  messages: MessageRepository;
  /** Provides the outbox repository for this account. */
  outbox: OutboxRepository;
  /** Provides the account-wide settings repository for this account. */
  accountSettings: AccountSettingsRepository;
  /** Provides the chat-scoped settings repository for this account. */
  chatSettings: ChatSettingsRepository;
  /** Provides the message tag repository for this account. */
  messageTags: MessageTagRepository;
  /** Provides the message reaction repository for this account. */
  messageReactions: MessageReactionRepository;
  /** Provides the per-chat projection state repository for this account. */
  chatProjections: ChatProjectionRepository;
  /** Provides projected administrator roles for system `admin` chats. */
  systemAdmins: SystemAdminRepository;
  /** Provides projected settings for system `admin` chats. */
  systemSettings: SystemSettingRepository;
  /** Provides projected profile fields for system `profiles` chats. */
  userMetadata: UserMetadataRepository;
  /** Provides the account-wide, device-only photo cache. */
  attachments: AttachmentRepository;
  /** Main Chat media events cached for rebuilding the gallery offline. */
  mainChatMedia: MainChatMediaRepository;
  /** Closes the account storage. */
  close(): Promise<void>;
}

export interface AccountStorageFactory {
  /** Opens or creates storage for an account. */
  open(accountId: string): Promise<AccountStorage>;
  /** Destroys all storage for an account. */
  destroy(accountId: string): Promise<void>;
}
