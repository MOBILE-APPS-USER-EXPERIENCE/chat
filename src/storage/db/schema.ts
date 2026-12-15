import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * Drizzle mirror of the account database in `docs/db-model.dbml` (STORE 2).
 *
 * Conventions:
 * - timestamps are epoch milliseconds in `integer` columns
 * - booleans are `integer` columns with `mode: 'boolean'`
 * - enums are `text` columns with a `CHECK` constraint and a TypeScript union type
 * - userids are stored lowercase; the mapper lowercases them before they reach a repository
 */

export const CHAT_VISIBILITIES = ["public", "private"] as const;
export const CHAT_ROLES = [
  "owner",
  "member",
  "invited",
  "admin",
  "none",
] as const;
export const MEMBER_ROLES = ["owner", "member", "invited"] as const;
export const OUTBOX_STATUSES = ["pending", "sending", "failed"] as const;

export type ChatVisibility = (typeof CHAT_VISIBILITIES)[number];
export type ChatRole = (typeof CHAT_ROLES)[number];
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

function inList(column: string, values: readonly string[]): string {
  return `${column} in (${values.map((value) => `'${value}'`).join(", ")})`;
}

export const chats = sqliteTable(
  "chats",
  {
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
    visibility: text("visibility", { enum: CHAT_VISIBILITIES }).notNull(),
    directchat: integer("directchat", { mode: "boolean" })
      .notNull()
      .default(false),
    role: text("role", { enum: CHAT_ROLES }).notNull(),
    joined: integer("joined", { mode: "boolean" }).notNull(),
    ownerUserid: text("owner_userid"),
    firstSeenAt: integer("first_seen_at").notNull(),
    missingSince: integer("missing_since"),
    goneAt: integer("gone_at"),
    syncedAt: integer("synced_at").notNull(),
    polledUpTo: integer("polled_up_to").notNull().default(0),
    lastPolledAt: integer("last_polled_at"),
  },
  () => [
    check(
      "chats_visibility_check",
      sql.raw(inList("visibility", CHAT_VISIBILITIES)),
    ),
    check("chats_role_check", sql.raw(inList("role", CHAT_ROLES))),
  ],
);

export const chatMembers = sqliteTable(
  "chat_members",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userid: text("userid").notNull(),
    role: text("role", { enum: MEMBER_ROLES }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.userid] }),
    check("chat_members_role_check", sql.raw(inList("role", MEMBER_ROLES))),
  ],
);

export const profiles = sqliteTable("profiles", {
  userid: text("userid").primaryKey(),
  hash: text("hash").notNull().unique(),
  nickname: text("nickname"),
  fullname: text("fullname"),
  fetchedAt: integer("fetched_at").notNull(),
  missingSince: integer("missing_since"),
});

export const rawMessages = sqliteTable(
  "raw_messages",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    id: integer("id").notNull(),
    userid: text("userid").notNull(),
    userNick: text("user_nick"),
    userFullname: text("user_fullname"),
    userHash: text("user_hash"),
    serverTime: text("server_time"),
    important: integer("important", { mode: "boolean" })
      .notNull()
      .default(false),
    text: text("text"),
    photoId: text("photo_id"),
    fileId: text("file_id"),
    position: text("position"),
    sentAt: integer("sent_at"),
    receivedAt: integer("received_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.id] })],
);

export const outbox = sqliteTable(
  "outbox",
  {
    clientMessageId: text("client_message_id").primaryKey(),
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    text: text("text"),
    photoUri: text("photo_uri"),
    fileUri: text("file_uri"),
    position: text("position"),
    important: integer("important", { mode: "boolean" })
      .notNull()
      .default(false),
    status: text("status", { enum: OUTBOX_STATUSES })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextRetryAt: integer("next_retry_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    check("outbox_status_check", sql.raw(inList("status", OUTBOX_STATUSES))),
    // Mirrors the `(status, next_retry_at)` index from docs/db-model.dbml; used by listDue().
    index("outbox_status_next_retry_idx").on(table.status, table.nextRetryAt),
  ],
);

/**
 * Scalar per-account settings (ADR-006 class B/C). `value` is a JSON string; the key set is
 * declared in `src/storage/settingsRegistry.ts`.
 */
export const accountSettings = sqliteTable("account_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Scalar per-chat settings. Cascades with the chat. */
export const chatSettings = sqliteTable(
  "chat_settings",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.key] })],
);

/**
 * One row per ACTIVE tag of a message, written by the projection service only (ADR-011).
 * `target` is an event id, never an integer message id: the table references `chats`, not
 * `raw_messages`, because `resetChat` deletes and re-inserts messages.
 */
export const messageTags = sqliteTable(
  "message_tags",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    tagKey: text("tag_key").notNull(),
    display: text("display").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.target, table.tagKey] }),
    index("message_tags_chat_tag_idx").on(table.chatId, table.tagKey),
  ],
);

/**
 * Per-chat projection state (ADR-006 class A, ADR-007). One row per chat.
 *
 * The projection service writes this row LAST, after the tag and reaction tables: a missing or
 * stale row therefore means "the tables may be incomplete, rebuild again". `version` is the
 * `PROJECTION_VERSION` of the code that wrote it, so a code change can force a rebuild.
 *
 * The summary columns are nullable because a chat can have no visible message yet.
 */
export const chatProjection = sqliteTable("chat_projection", {
  chatId: integer("chat_id")
    .primaryKey()
    .references(() => chats.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  /** Highest server message id that was projected. */
  upToId: integer("up_to_id").notNull(),
  /** Visible incoming messages after the signed-in user's read position. */
  unreadCount: integer("unread_count").notNull().default(0),
  /** Stable key of the member list the projection was built from. */
  membersKey: text("members_key").notNull(),
  displayName: text("display_name"),
  lastVisibleId: integer("last_visible_id"),
  /** Clipped to 200 UTF-16 units without splitting a surrogate pair. */
  lastText: text("last_text"),
  lastAuthor: text("last_author"),
  lastTime: integer("last_time"),
  updatedAt: integer("updated_at").notNull(),
});

/** One row per ACTIVE reaction, written by the projection service only. `userid` is lowercase. */
export const messageReactions = sqliteTable(
  "message_reactions",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    userid: text("userid").notNull(),
    emoji: text("emoji").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.chatId, table.target, table.userid, table.emoji],
    }),
  ],
);

export const systemAdmins = sqliteTable(
  "system_admins",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userid: text("userid").notNull(),
    isOwner: integer("is_owner", { mode: "boolean" }).notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.userid] })],
);

export const systemSettings = sqliteTable(
  "system_settings",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.key] })],
);

export const userMetadata = sqliteTable(
  "user_metadata",
  {
    chatId: integer("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userid: text("userid").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.userid, table.key] }),
  ],
);

export const attachments = sqliteTable("attachments", {
  photoId: text("photo_id").primaryKey(),
  contentType: text("content_type"),
  base64: text("base64").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Cached Main Chat media events; chat 0 is not part of the chat database. */
export const mainChatMediaEvents = sqliteTable("main_chat_media_events", {
  id: integer("server_id").primaryKey(),
  userHash: text("user_hash").notNull(),
  text: text("text").notNull(),
  photoId: text("photo_id"),
  updatedAt: integer("updated_at").notNull(),
});
