export type ChatRole = "owner" | "member" | "invited" | "admin" | "none";
export type MemberRole = "owner" | "member" | "invited";

export type ChatRow = {
  id: number;
  name: string;
  visibility: "public" | "private";
  directchat: boolean;
  role: ChatRole;
  joined: boolean;
  ownerUserid: string | null;
  firstSeenAt: number;
  missingSince: number | null;
  goneAt: number | null;
  syncedAt: number;
  polledUpTo: number;
  lastPolledAt: number | null;
};

export type ChatSnapshot = {
  id: number;
  name: string;
  visibility: "public" | "private";
  directchat: boolean;
  role: ChatRole;
  joined: boolean;
  ownerUserid: string | null;
  members: { userid: string; role: MemberRole }[];
};

export type ProfileRow = {
  /** Lowercase userid; the mapper lowercases userids before they reach a repository. */
  userid: string;
  hash: string;
  nickname: string | null;
  fullname: string | null;
  fetchedAt: number;
  missingSince: number | null;
};

export type RawMessageInput = {
  id: number;
  userid: string;
  userNick: string | null;
  userFullname: string | null;
  userHash: string | null;
  serverTime: string | null;
  sentAt: number | null;
  important: boolean;
  text: string | null;
  photoId: string | null;
  fileId: string | null;
  position: string | null;
};

export type RawMessage = RawMessageInput & {
  chatId: number;
  receivedAt: number;
};

export type OutboxStatus = "pending" | "sending" | "failed";

export type OutboxInput = {
  chatId: number;
  text: string | null;
  important: boolean;
  /** Data URIs keep selected bytes available for retries until the outbox row is removed. */
  photoUri: string | null;
  fileUri: string | null;
  position: string | null;
};

export type OutboxRow = OutboxInput & {
  clientMessageId: string;
  status: OutboxStatus;
  attempts: number;
  nextRetryAt: number | null;
  lastError: string | null;
  createdAt: number;
};

/** Cached photo; updatedAt is its throttled last-access timestamp. */
export type AttachmentRow = {
  photoId: string;
  contentType: string | null;
  base64: string;
  updatedAt: number;
};

export type MainChatMediaEvent = {
  id: number;
  userHash: string;
  text: string;
  photoId: string | null;
};

/** A stored settings value. `value` is a JSON string; `updatedAt` is epoch ms. */
export type SettingRow = {
  value: string;
  updatedAt: number;
};

/** A chat-scoped settings value, including the chat it belongs to. */
export type ChatSettingRow = SettingRow & {
  chatId: number;
  key: string;
};

/**
 * One active tag of a message, written by the projection service (ADR-011). `target` is an
 * event id, never an integer message id.
 */
export type MessageTagRow = {
  chatId: number;
  target: string;
  tagKey: string;
  display: string;
  updatedAt: number;
};

/** One active reaction of a message. `userid` is stored lowercase. */
export type MessageReactionRow = {
  chatId: number;
  target: string;
  userid: string;
  emoji: string;
  updatedAt: number;
};

/**
 * Projection state of one strict chat (ADR-006 class A, ADR-007). Written LAST by the projection
 * service, after the tag and reaction tables: a missing or stale row means the tables may be
 * incomplete, so the chat is rebuilt again.
 */
export type ChatProjectionRow = {
  chatId: number;
  /** `PROJECTION_VERSION` of the code that wrote the row. */
  version: number;
  /** Highest projected server message id. */
  upToId: number;
  /** Visible, incoming messages after this account's read position. */
  unreadCount: number;
  /** Stable key of the member list the projection was built from. */
  membersKey: string;
  displayName: string | null;
  lastVisibleId: number | null;
  /** Clipped to 200 UTF-16 units without splitting a surrogate pair. */
  lastText: string | null;
  lastAuthor: string | null;
  lastTime: number | null;
  updatedAt: number;
};

/** Input for `replaceProjected`: the chat id is the argument, not part of the row. */
export type ProjectedTagInput = Omit<MessageTagRow, "chatId" | "updatedAt">;
export type ProjectedReactionInput = Omit<MessageReactionRow, "chatId" | "updatedAt">;

/** One projected administrator of a system `admin` chat. */
export type SystemAdminRow = {
  chatId: number;
  userid: string;
  isOwner: boolean;
  updatedAt: number;
};

export type ProjectedSystemAdminInput = Omit<
  SystemAdminRow,
  "chatId" | "updatedAt"
>;

/** Complete one-chat projection replacement, including the state row written last. */
export type ProjectedChatDataInput = {
  tags: readonly ProjectedTagInput[];
  reactions: readonly ProjectedReactionInput[];
  admins: readonly ProjectedSystemAdminInput[];
  settings: readonly ProjectedSystemSettingInput[];
  metadata: readonly ProjectedUserMetadataInput[];
  state: ChatProjectionRow;
};

/** One projected setting of a system `admin` chat. `value` is a JSON string. */
export type SystemSettingRow = {
  chatId: number;
  key: string;
  value: string;
  updatedAt: number;
};

export type ProjectedSystemSettingInput = Omit<
  SystemSettingRow,
  "chatId" | "updatedAt"
>;

/** One projected profile field of a system `profiles` chat. */
export type UserMetadataRow = {
  chatId: number;
  userid: string;
  key: string;
  value: string;
  updatedAt: number;
};

export type ProjectedUserMetadataInput = Omit<
  UserMetadataRow,
  "chatId" | "updatedAt"
>;

export type ServerEntry = { id: string; name: string; url: string };

export type AccountEntry = {
  id: string;
  serverId: string;
  userid: string;
  userHash?: string;
  nickname?: string;
  status: "active" | "server_deleted";
  createdAt: number;
  lastLoginAt?: number;
};
