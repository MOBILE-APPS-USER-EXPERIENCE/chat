// src_envelope_types.ts
export type ChatKind = "group" | "direct" | "personal" | "system" | "study-room" | "forum" | "forum-post";
export type SystemPurpose = "admin" | "profiles";

/** The decoded chat header (envelope spec section 3). The server chat name is `cc1.<base64url JSON>`. */
export interface ChatHeader {
  kind: ChatKind;
  moderation: boolean;
  /** Display name, 2 to 100 UTF-16 units. */
  name: string;
  purpose?: SystemPurpose;
}

export type Reference = string; //NOSONAR it is just for type clarity, not a real type

export interface MessagePayload {
  text: string;
  replyTo?: { eventId: Reference; quote: string };
  attachments?: { photo?: string; file?: string };
}

export interface EditPayload {
  target: Reference;
  text: string;
}

export interface DeletePayload {
  target: Reference;
}

export interface ForumPostPayload {
  chat: number;
  title: string;
  preview: string;
}

export interface ReactionPayload {
  target: Reference;
  emoji: string;
  active: boolean;
}

export interface ReadPayload {
  target: Reference;
}

export interface TagPayload {
  target: Reference;
  tag: string;
  active: boolean;
}

/** ADR-009: marks or unmarks the target as a question (study rooms). */
export interface QuestionPayload {
  target: Reference;
  active: boolean;
}

/** ADR-009/020: the vote of one participant for a message. */
export interface VotePayload {
  target: Reference;
  active: boolean;
  value?: 1 | -1;
}

/** ADR-013: a deadline in a chat (lab chats in the UI). The last event per `rid` wins. */
export interface ReminderPayload {
  /** Stable id of the reminder; every change repeats it. */
  rid: Reference;
  /** 1 to 80 UTF-16 units. */
  title: string;
  /** Due time in Unix milliseconds. */
  due: number;
  /** Optional note, at most 300 UTF-16 units. */
  note?: string;
  state: "open" | "done" | "deleted";
}

/** ADR-013: the current state of one reminder after all its events. */
export interface ReminderState {
  rid: string;
  title: string;
  due: number;
  note: string | null;
  done: boolean;
  /** Author of the first event, i.e. who created the reminder. */
  createdBy: string;
  /** Author of the last event. */
  changedBy: string;
}

export interface ChatRenamePayload {
  name: string;
}

export interface PreferenceSetPayload {
  key: "learning_status" | "mute" | "read_marker";
  chatId?: number;
  value: unknown;
}

export interface GalleryAddPayload {
  name: string;
}

export interface GalleryRemovePayload {
  image: string;
}

export interface ProfileImagePayload {
  image: string | null;
}

export interface RolePayload {
  userid: string;
}

export interface RegistrySetPayload {
  key: string;
  value: unknown;
}

export interface ProfileSetPayload {
  key: "status" | "bio";
  value: string;
}

export interface AvatarPayload {
  remove?: boolean;
}

export interface LobbyJoinPayload {
  chat: number;
  proof: string;
}

export type PayloadlessEventType = "joined" | "left" | "chat.image";
export type KnownEventType =
  | "message"
  | "edit"
  | "delete"
  | "forum.post"
  | "reaction"
  | "read"
  | "tag"
  | "question"
  | "vote"
  | "reminder"
  | "joined"
  | "left"
  | "gallery.add"
  | "gallery.remove"
  | "profile.image"
  | "chat.rename"
  | "chat.image"
  | "preference.set"
  | "role.grant"
  | "role.revoke"
  | "registry.set"
  | "profile.set"
  | "avatar"
  | "lobby.join";

export type KnownEventPayload =
  | MessagePayload
  | EditPayload
  | DeletePayload
  | ForumPostPayload
  | ReactionPayload
  | ReadPayload
  | TagPayload
  | QuestionPayload
  | VotePayload
  | ReminderPayload
  | Record<string, never>
  | ChatRenamePayload
  | GalleryAddPayload
  | GalleryRemovePayload
  | ProfileImagePayload
  | PreferenceSetPayload
  | RolePayload
  | RegistrySetPayload
  | ProfileSetPayload
  | AvatarPayload
  | LobbyJoinPayload;

export interface EnvelopeEvent<T extends string = string, P = Record<string, unknown>> {
  id: string;
  type: T;
  payload: P;
}

export type KnownEnvelopeEvent =
  | EnvelopeEvent<"message", MessagePayload>
  | EnvelopeEvent<"edit", EditPayload>
  | EnvelopeEvent<"delete", DeletePayload>
  | EnvelopeEvent<"forum.post", ForumPostPayload>
  | EnvelopeEvent<"reaction", ReactionPayload>
  | EnvelopeEvent<"read", ReadPayload>
  | EnvelopeEvent<"tag", TagPayload>
  | EnvelopeEvent<"question", QuestionPayload>
  | EnvelopeEvent<"vote", VotePayload>
  | EnvelopeEvent<"reminder", ReminderPayload>
  | EnvelopeEvent<"joined" | "left", Record<string, never>>
  | MainChatMediaEvent
  | EnvelopeEvent<"chat.rename", ChatRenamePayload>
  | EnvelopeEvent<"chat.image", Record<string, never>>
  | EnvelopeEvent<"preference.set", PreferenceSetPayload>
  | EnvelopeEvent<"role.grant" | "role.revoke", RolePayload>
  | EnvelopeEvent<"registry.set", RegistrySetPayload>
  | EnvelopeEvent<"profile.set", ProfileSetPayload>
  | EnvelopeEvent<"avatar", AvatarPayload>
  | EnvelopeEvent<"lobby.join", LobbyJoinPayload>;

export type MainChatMediaEvent =
  | EnvelopeEvent<"gallery.add", GalleryAddPayload>
  | EnvelopeEvent<"gallery.remove", GalleryRemovePayload>
  | EnvelopeEvent<"profile.image", ProfileImagePayload>;

/**
 * `Omit` that distributes over a union, so each member keeps its own payload type instead of
 * collapsing into the union of all payloads.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A known event before its id is assigned: the id is generated when the event is enqueued. */
export type NewEnvelopeEvent = DistributiveOmit<KnownEnvelopeEvent, "id">;

export interface DecodedEnvelopeEvent extends EnvelopeEvent {
  payload: Record<string, unknown>;
}

export interface UnknownEnvelopeEvent extends EnvelopeEvent {
  payload: Record<string, unknown>;
}

export type DecodeFailureReason =
  | "not_cc1"
  | "newer_version"
  | "too_long"
  | "bad_base64"
  | "bad_utf8"
  | "bad_json"
  | "not_object"
  | "bad_id"
  | "bad_type"
  | "bad_payload";

export type DecodeResult =
  | { ok: true; event: DecodedEnvelopeEvent }
  | { ok: false; reason: DecodeFailureReason };

export type ValidationResult =
  | { ok: true; event: KnownEnvelopeEvent; known: true }
  | { ok: true; event: DecodedEnvelopeEvent; known: false }
  | { ok: false; reason: "bad_payload" };

export type Participation = "verified" | "unverified" | "outsider";

export interface ProjectionRow {
  serverId: number;
  author: string;
  text: string | null;
  photoId?: string | null;
  fileId?: string | null;
}

export interface ProjectionChat {
  id: number;
  name: string;
  ownerUserid: string | null;
  directchat: boolean;
  visibility: string;
}

export interface ProjectChatInput {
  chat: ProjectionChat;
  rows: ProjectionRow[];
  participants: string[];
  selfUserid: string | null;
  postChats?: ReadonlyMap<number, { ownerUserid: string | null; kind: ChatKind; gone: boolean }>;
  registeredSettings?: Readonly<Record<string, (value: unknown) => boolean>>;
}

export interface ForumPost extends ForumPostPayload {
  eventId: string;
  serverId: number;
  author: string;
}

export type TimelineKind = "message" | "system" | "unreadable" | "newer-version";

export interface OutsiderGroup {
  id: number;
  count: number;
}

export interface TimelineItem {
  serverId: number;
  kind: TimelineKind;
  author: string;
  eventId: string | null;
  participation: Participation;
  text?: string;
  attachments?: MessageAttachment[];
  edited?: boolean;
  deleted?: boolean;
  replyTo?: Reference | null;
  systemEvent?: "joined" | "left" | "chat.rename";
  renamedTo?: string;
  outsiderGroup?: OutsiderGroup;
}

export type AttachmentKind = "photo" | "file";

export type MessageAttachment = {
  kind: AttachmentKind;
  name: string;
  serverId?: string;
};

export interface ProjectChatResult {
  /** `null` when the chat name is no valid header: the projection is then empty. */
  header: ChatHeader | null;
  displayName: string;
  timeline: TimelineItem[];
  forumPosts: ForumPost[];
  reactions: Record<string, Record<string, string[]>>;
  /** Highest message server id each author has read in this chat. */
  readMarkers: Record<string, number>;
  tags: Record<string, { key: string; display: string }[]>;
  /** ADR-009: targets that are active questions, oldest first. */
  questions: string[];
  /** ADR-009: authors with an active vote, per target. */
  votes: Record<string, string[]>;
  /** ADR-020: vote totals for forum-post messages. */
  forumVotes?: Record<string, { up: number; down: number; score: number; ownVote: 1 | -1 | null }>;
  /** ADR-013: reminders that are not deleted, by due time. */
  reminders: ReminderState[];
  preferences: Record<string, Record<string, unknown>>;
  admins: string[];
  settings: Record<string, unknown>;
  userMetadata: Record<string, { status?: string; bio?: string; avatarPhotoId?: string | null }>;
  counters: {
    undecodable: number;
    newerVersion: number;
    unknownType: number;
    rejected: number;
    duplicates: number;
    /** Rows that are not envelope events. They are hidden (ADR-011). */
    plain: number;
  };
}
