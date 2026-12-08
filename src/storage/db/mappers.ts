import type {
  ChatProjectionRow,
  ChatRow,
  ChatSettingRow,
  MessageReactionRow,
  MessageTagRow,
  OutboxRow,
  ProfileRow,
  RawMessage,
  SettingRow,
  SystemAdminRow,
  SystemSettingRow,
  UserMetadataRow,
} from "../types";
import type {
  accountSettings,
  chatMembers,
  chatProjection,
  chatSettings,
  chats,
  messageReactions,
  messageTags,
  outbox,
  profiles,
  rawMessages,
  systemAdmins,
  systemSettings,
  userMetadata,
} from "./schema";

/**
 * Row → domain mappers. They list every field explicitly so a schema change cannot silently
 * leak extra columns into the domain objects (the contracts compare with `toEqual`).
 */

type ChatRowDb = typeof chats.$inferSelect;
type MemberRowDb = typeof chatMembers.$inferSelect;
type ProfileRowDb = typeof profiles.$inferSelect;
type MessageRowDb = typeof rawMessages.$inferSelect;
type OutboxRowDb = typeof outbox.$inferSelect;
type AccountSettingRowDb = typeof accountSettings.$inferSelect;
type ChatSettingRowDb = typeof chatSettings.$inferSelect;
type MessageTagRowDb = typeof messageTags.$inferSelect;
type MessageReactionRowDb = typeof messageReactions.$inferSelect;
type ChatProjectionRowDb = typeof chatProjection.$inferSelect;
type SystemAdminRowDb = typeof systemAdmins.$inferSelect;
type SystemSettingRowDb = typeof systemSettings.$inferSelect;
type UserMetadataRowDb = typeof userMetadata.$inferSelect;

export function toChatRow(row: ChatRowDb): ChatRow {
  return {
    id: row.id,
    name: row.name,
    visibility: row.visibility,
    directchat: row.directchat,
    role: row.role,
    joined: row.joined,
    ownerUserid: row.ownerUserid,
    firstSeenAt: row.firstSeenAt,
    missingSince: row.missingSince,
    goneAt: row.goneAt,
    syncedAt: row.syncedAt,
    polledUpTo: row.polledUpTo,
    lastPolledAt: row.lastPolledAt,
  };
}

export function toMemberRow(row: MemberRowDb): {
  userid: string;
  role: MemberRowDb["role"];
} {
  return { userid: row.userid, role: row.role };
}

export function toProfileRow(row: ProfileRowDb): ProfileRow {
  return {
    userid: row.userid,
    hash: row.hash,
    nickname: row.nickname,
    fullname: row.fullname,
    fetchedAt: row.fetchedAt,
    missingSince: row.missingSince,
  };
}

export function toRawMessage(row: MessageRowDb): RawMessage {
  return {
    chatId: row.chatId,
    id: row.id,
    userid: row.userid,
    userNick: row.userNick,
    userFullname: row.userFullname,
    userHash: row.userHash,
    serverTime: row.serverTime,
    sentAt: row.sentAt,
    important: row.important,
    text: row.text,
    photoId: row.photoId,
    fileId: row.fileId,
    position: row.position,
    receivedAt: row.receivedAt,
  };
}

export function toOutboxRow(row: OutboxRowDb): OutboxRow {
  return {
    clientMessageId: row.clientMessageId,
    chatId: row.chatId,
    text: row.text,
    photoUri: row.photoUri,
    fileUri: row.fileUri,
    position: row.position,
    important: row.important,
    status: row.status,
    attempts: row.attempts,
    nextRetryAt: row.nextRetryAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
  };
}

export function toSettingRow(row: AccountSettingRowDb): SettingRow {
  return { value: row.value, updatedAt: row.updatedAt };
}

export function toChatSettingRow(row: ChatSettingRowDb): ChatSettingRow {
  return {
    chatId: row.chatId,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}

export function toMessageTagRow(row: MessageTagRowDb): MessageTagRow {
  return {
    chatId: row.chatId,
    target: row.target,
    tagKey: row.tagKey,
    display: row.display,
    updatedAt: row.updatedAt,
  };
}

export function toMessageReactionRow(
  row: MessageReactionRowDb,
): MessageReactionRow {
  return {
    chatId: row.chatId,
    target: row.target,
    userid: row.userid,
    emoji: row.emoji,
    updatedAt: row.updatedAt,
  };
}

export function toChatProjectionRow(
  row: ChatProjectionRowDb,
): ChatProjectionRow {
  return {
    chatId: row.chatId,
    version: row.version,
    upToId: row.upToId,
    unreadCount: row.unreadCount,
    membersKey: row.membersKey,
    displayName: row.displayName,
    lastVisibleId: row.lastVisibleId,
    lastText: row.lastText,
    lastAuthor: row.lastAuthor,
    lastTime: row.lastTime,
    updatedAt: row.updatedAt,
  };
}

export function toSystemAdminRow(row: SystemAdminRowDb): SystemAdminRow {
  return {
    chatId: row.chatId,
    userid: row.userid,
    isOwner: row.isOwner,
    updatedAt: row.updatedAt,
  };
}

export function toSystemSettingRow(row: SystemSettingRowDb): SystemSettingRow {
  return {
    chatId: row.chatId,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}

export function toUserMetadataRow(row: UserMetadataRowDb): UserMetadataRow {
  return {
    chatId: row.chatId,
    userid: row.userid,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}
