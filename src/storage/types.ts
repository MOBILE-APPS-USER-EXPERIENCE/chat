import type { StrictUpgrade } from "../envelope";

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
  /**
   * The detected owner `chat.upgrade` of this chat, or null. Local: written by the poll when it
   * first sees a valid upgrade, never overwritten by `applySnapshot`, cleared by `resetChat`.
   */
  strictUpgrade: StrictUpgrade | null;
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
  // photoUri/fileUri/position are columns in the dbml schema for future attachment work;
  // accept and store them but always pass null for now (#38 is text-only).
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
 * Who wrote a tag or reaction row. All rows of one chat share the same origin:
 * `local` = written by the user in a foreign chat (device-only), `event` = written by the
 * envelope projector in a strict chat.
 */
export type ClientDataOrigin = "event" | "local";

/**
 * One active tag of a message. `target` is a message reference (event id or `m<serverId>`),
 * never an integer message id.
 */
export type MessageTagRow = {
  chatId: number;
  target: string;
  tagKey: string;
  display: string;
  origin: ClientDataOrigin;
  updatedAt: number;
};

/** One active reaction of a message. `userid` is stored lowercase. */
export type MessageReactionRow = {
  chatId: number;
  target: string;
  userid: string;
  emoji: string;
  origin: ClientDataOrigin;
  updatedAt: number;
};

/** Input for `replaceForTarget`: the tag key is derived by the caller. */
export type MessageTagInput = {
  tagKey: string;
  display: string;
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
export type ProjectedTagInput = Omit<MessageTagRow, "chatId" | "origin" | "updatedAt">;
export type ProjectedReactionInput = Omit<
  MessageReactionRow,
  "chatId" | "origin" | "updatedAt"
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
