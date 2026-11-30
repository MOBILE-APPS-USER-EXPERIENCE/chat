export type ChatKind = "group" | "direct" | "personal" | "system";

export interface ChatHeader {
  kind: ChatKind;
  moderation: boolean;
}

/**
 * A chat that became strict through a `chat.upgrade` event instead of a name header
 * (ADR-007 section 3). `fromId` is the server id of the upgrade row: the strict start.
 */
export interface StrictUpgrade {
  fromId: number;
  kind: ChatKind;
  moderation: boolean;
}

export type Reference = string;

export interface MessagePayload {
  text: string;
  replyTo?: { eventId: Reference; quote: string };
}

export interface EditPayload {
  target: Reference;
  text: string;
}

export interface DeletePayload {
  target: Reference;
}

export interface ReactionPayload {
  target: Reference;
  emoji: string;
  active: boolean;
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

/** ADR-009: the vote of one participant for a question. */
export interface VotePayload {
  target: Reference;
  active: boolean;
}

export interface ChatRenamePayload {
  name: string;
}

export interface ChatUpgradePayload {
  kind: ChatKind;
  moderation?: boolean;
}

export interface PreferenceSetPayload {
  key: "learning_status" | "mute" | "read_marker";
  chatId?: number;
  value: unknown;
}

export type PayloadlessEventType = "joined" | "left";
export type KnownEventType =
  | "message"
  | "edit"
  | "delete"
  | "reaction"
  | "tag"
  | "question"
  | "vote"
  | "joined"
  | "left"
  | "chat.rename"
  | "chat.upgrade"
  | "preference.set";

export type KnownEventPayload =
  | MessagePayload
  | EditPayload
  | DeletePayload
  | ReactionPayload
  | TagPayload
  | QuestionPayload
  | VotePayload
  | Record<string, never>
  | ChatRenamePayload
  | ChatUpgradePayload
  | PreferenceSetPayload;

export interface EnvelopeEvent<T extends string = string, P = Record<string, unknown>> {
  id: string;
  type: T;
  payload: P;
}

export type KnownEnvelopeEvent =
  | EnvelopeEvent<"message", MessagePayload>
  | EnvelopeEvent<"edit", EditPayload>
  | EnvelopeEvent<"delete", DeletePayload>
  | EnvelopeEvent<"reaction", ReactionPayload>
  | EnvelopeEvent<"tag", TagPayload>
  | EnvelopeEvent<"question", QuestionPayload>
  | EnvelopeEvent<"vote", VotePayload>
  | EnvelopeEvent<"joined" | "left", Record<string, never>>
  | EnvelopeEvent<"chat.rename", ChatRenamePayload>
  | EnvelopeEvent<"chat.upgrade", ChatUpgradePayload>
  | EnvelopeEvent<"preference.set", PreferenceSetPayload>;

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

export type ProjectionSource = "event" | "plain" | "legacy";
export type Participation = "verified" | "unverified" | "outsider";

export interface ProjectionRow {
  serverId: number;
  author: string;
  text: string | null;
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
  source: ProjectionSource;
  participation: Participation;
  text?: string;
  edited?: boolean;
  deleted?: boolean;
  replyTo?: Reference | null;
  displayLabel?: string;
  systemEvent?: "joined" | "left" | "chat.rename";
  renamedTo?: string;
  outsiderGroup?: OutsiderGroup;
}

export interface ProjectChatResult {
  mode: "foreign" | "strict";
  header: ChatHeader | null;
  startServerId: number | null;
  displayName: string;
  timeline: TimelineItem[];
  reactions: Record<string, Record<string, string[]>>;
  tags: Record<string, { key: string; display: string }[]>;
  /** ADR-009: targets that are active questions, oldest first. */
  questions: string[];
  /** ADR-009: authors with an active vote, per target. */
  votes: Record<string, string[]>;
  preferences: Record<string, Record<string, unknown>>;
  counters: {
    undecodable: number;
    newerVersion: number;
    unknownType: number;
    rejected: number;
    duplicates: number;
  };
}
