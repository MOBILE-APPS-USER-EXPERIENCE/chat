import type {
  AttachmentRow,
  ChatProjectionRow,
  ChatRow,
  ChatSettingRow,
  MessageReactionRow,
  MessageTagRow,
  MainChatMediaEvent,
  OutboxRow,
  ProfileRow,
  RawMessage,
  SettingRow,
  SystemAdminRow,
  SystemSettingRow,
  UserMetadataRow,
} from "../types";

export type MemberRow = {
  userid: string;
  role: "owner" | "member" | "invited";
};

export class MemoryDb {
  chats = new Map<number, ChatRow>();
  members = new Map<number, MemberRow[]>();
  messages = new Map<number, Map<number, RawMessage>>();
  profiles = new Map<string, ProfileRow>();
  outbox = new Map<string, OutboxRow>();
  /** Account-wide settings, keyed by setting key. */
  accountSettings = new Map<string, SettingRow>();
  /** Chat-scoped settings, keyed by chat id and then by setting key. */
  chatSettings = new Map<number, Map<string, SettingRow>>();
  /** Active tags, keyed by chat id and then by `target\u0000tagKey`. */
  messageTags = new Map<number, Map<string, MessageTagRow>>();
  /** Active reactions, keyed by chat id and then by `target\u0000userid\u0000emoji`. */
  messageReactions = new Map<number, Map<string, MessageReactionRow>>();
  /** Projection state of a strict chat, keyed by chat id. */
  chatProjections = new Map<number, ChatProjectionRow>();
  /** Projected administrators, keyed by chat id and userid. */
  systemAdmins = new Map<number, Map<string, SystemAdminRow>>();
  /** Projected system settings, keyed by chat id and setting key. */
  systemSettings = new Map<number, Map<string, SystemSettingRow>>();
  /** Projected profile fields, keyed by chat id and `userid\u0000key`. */
  userMetadata = new Map<number, Map<string, UserMetadataRow>>();
  attachments = new Map<string, AttachmentRow>();
  mainChatMedia = new Map<number, MainChatMediaEvent>();
}

/** Composite map key for the tag and reaction maps. `\u0000` cannot occur in a reference. */
export function clientDataKey(...parts: string[]): string {
  return parts.join("\u0000");
}

/** Plain code-unit comparison, matching `ORDER BY` in SQLite (BINARY collation). */
export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Copies a chat-scoped settings row so callers cannot mutate stored state. */
export function copyChatSetting(row: ChatSettingRow): ChatSettingRow {
  return {
    chatId: row.chatId,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}
