import type { OutboxRow, RawMessage } from "../storage/types";

/*
 * Editing and deleting sent messages: client-side conventions, see
 * docs/adr/adr-006_message-edit-convention.md and docs/adr/adr-007_message-delete-convention.md.
 *
 * The server can neither edit nor delete messages. Both actions are ordinary text messages in
 * the same chat:
 *
 *   [edit:<id of the original message>] <new text>
 *   [delete:<id of the original message>]
 *   [question:<id>] [unquestion:<id>] [upvote:<id>] [unvote:<id>]   (study rooms, ADR-008)
 *
 * This app hides these action messages and shows their effect on the original. Other chat apps
 * show them as normal messages, and the original text stays on the server.
 * Building and parsing the formats happens only in this file.
 */

export const EDIT_PREFIX = "[edit:";
export const DELETE_PREFIX = "[delete:";
const EDIT_PATTERN = /^\[edit:(\d+)\] ([\s\S]*)$/;
const DELETE_PATTERN = /^\[delete:(\d+)\]$/;

/** Questions and upvotes in study rooms, see docs/adr/adr-008_study-room-questions.md. */
export type QuestionActionType = "question" | "unquestion" | "upvote" | "unvote";
const QUESTION_ACTION_PREFIXES = ["[question:", "[unquestion:", "[upvote:", "[unvote:"];
const QUESTION_ACTION_PATTERN = /^\[(question|unquestion|upvote|unvote):(\d+)\]$/;

/** Shown instead of a deleted message in the chat, and in the chat list preview. */
export const DELETED_MESSAGE_TEXT = "Diese Nachricht wurde gelöscht";
export const DELETED_PREVIEW_TEXT = "Nachricht gelöscht";

export type ParsedEdit = { targetId: number; text: string };

/** Builds the text of an edit message for the original message `originalId`. */
export function buildEditText(originalId: number, text: string): string {
  return `${EDIT_PREFIX}${originalId}] ${text.trim()}`;
}

/** Reads an edit message, or returns null for normal text (and for edits with empty text). */
export function parseEditText(text: string | null | undefined): ParsedEdit | null {
  if (!text?.startsWith(EDIT_PREFIX)) return null;
  const match = EDIT_PATTERN.exec(text);
  if (!match) return null;
  const targetId = Number(match[1]);
  const newText = match[2].trim();
  if (!Number.isSafeInteger(targetId) || newText.length === 0) return null;
  return { targetId, text: newText };
}

/** Builds the text of a delete message for the original message `originalId`. */
export function buildDeleteText(originalId: number): string {
  return `${DELETE_PREFIX}${originalId}]`;
}

/** Reads a delete message, or returns null for any other text. */
export function parseDeleteText(text: string | null | undefined): { targetId: number } | null {
  if (!text?.startsWith(DELETE_PREFIX)) return null;
  const match = DELETE_PATTERN.exec(text.trim());
  if (!match) return null;
  const targetId = Number(match[1]);
  return Number.isSafeInteger(targetId) ? { targetId } : null;
}

/** Builds a question or vote event for the original message `originalId` (ADR-008). */
export function buildQuestionActionText(type: QuestionActionType, originalId: number): string {
  return `[${type}:${originalId}]`;
}

/** Reads a question or vote event, or returns null for any other text. */
export function parseQuestionActionText(
  text: string | null | undefined,
): { type: QuestionActionType; targetId: number } | null {
  if (!text?.startsWith("[")) return null;
  const match = QUESTION_ACTION_PATTERN.exec(text.trim());
  if (!match) return null;
  const targetId = Number(match[2]);
  return Number.isSafeInteger(targetId)
    ? { type: match[1] as QuestionActionType, targetId }
    : null;
}

/** True when the text uses the edit format, valid or not. */
export function isEditMessageText(text: string | null | undefined): boolean {
  return text?.startsWith(EDIT_PREFIX) ?? false;
}

/** True for edit, delete, question and vote messages, valid or not. Such messages are never shown as bubbles. */
export function isActionMessageText(text: string | null | undefined): boolean {
  return isEditMessageText(text) || (text?.startsWith(DELETE_PREFIX) ?? false) ||
    QUESTION_ACTION_PREFIXES.some((prefix) => text?.startsWith(prefix) ?? false);
}

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** An action counts only for a normal original by the same author that is older than the action. */
function appliesTo(action: RawMessage, original: RawMessage | undefined): original is RawMessage {
  return (
    original !== undefined &&
    !isActionMessageText(original.text) &&
    sameUser(original.userid, action.userid) &&
    action.id > original.id
  );
}

/**
 * Hides edit and delete messages and applies them to their originals:
 * - deleted originals keep their place and time, but lose their text (`deletedIds`),
 * - otherwise the newest valid edit text replaces the text (`editedIds`).
 * A delete wins over every edit. Invalid actions (other author, unknown original) are hidden too.
 */
export function applyMessageActions(messages: readonly RawMessage[]): {
  messages: RawMessage[];
  editedIds: Set<number>;
  deletedIds: Set<number>;
} {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const latestEdit = new Map<number, { id: number; text: string }>();
  const deletedIds = new Set<number>();

  for (const message of messages) {
    const deletion = parseDeleteText(message.text);
    if (deletion !== null) {
      if (appliesTo(message, byId.get(deletion.targetId))) deletedIds.add(deletion.targetId);
      continue;
    }
    const edit = parseEditText(message.text);
    if (edit === null || !appliesTo(message, byId.get(edit.targetId))) continue;
    const current = latestEdit.get(edit.targetId);
    if (current === undefined || message.id > current.id) {
      latestEdit.set(edit.targetId, { id: message.id, text: edit.text });
    }
  }

  const visible: RawMessage[] = [];
  const editedIds = new Set<number>();
  for (const message of messages) {
    if (isActionMessageText(message.text)) continue;
    if (deletedIds.has(message.id)) {
      visible.push({ ...message, text: null, photoId: null, fileId: null });
      continue;
    }
    const edit = latestEdit.get(message.id);
    if (edit) editedIds.add(message.id);
    visible.push(edit ? { ...message, text: edit.text } : message);
  }
  return { messages: visible, editedIds, deletedIds };
}

export type PendingAction =
  | (OutboxRow & { action: "edit"; editText: string })
  | (OutboxRow & { action: "delete" });

/**
 * Edit and delete messages still in the outbox, one per original message, so the original can
 * show "wird gespeichert…" / "wird gelöscht…" instead of a pending bubble. A delete wins.
 */
export function pendingActionsByTarget(rows: readonly OutboxRow[]): Map<number, PendingAction> {
  const result = new Map<number, PendingAction>();
  for (const row of rows) {
    const deletion = parseDeleteText(row.text);
    if (deletion !== null) {
      result.set(deletion.targetId, { ...row, action: "delete" });
      continue;
    }
    const edit = parseEditText(row.text);
    if (edit === null) continue;
    const current = result.get(edit.targetId);
    if (current?.action === "delete") continue;
    if (current === undefined || row.createdAt >= current.createdAt) {
      result.set(edit.targetId, { ...row, action: "edit", editText: edit.text });
    }
  }
  return result;
}

/**
 * For the message search, which reads each chat newest first: returns the message as this app
 * shows it (latest edit text), or null for action messages and deleted messages.
 * Works because an action is always newer than its original. Create one resolver per chat.
 */
export function createNewestFirstResolver(): (message: RawMessage) => RawMessage | null {
  const deletedBy = new Map<number, string>();
  const editedBy = new Map<number, { userid: string; text: string }>();
  return (message) => {
    const deletion = parseDeleteText(message.text);
    if (deletion !== null) {
      if (!deletedBy.has(deletion.targetId)) deletedBy.set(deletion.targetId, message.userid);
      return null;
    }
    const edit = parseEditText(message.text);
    if (edit !== null) {
      // Newest first: the first valid-looking edit seen is the latest one.
      if (!editedBy.has(edit.targetId)) {
        editedBy.set(edit.targetId, { userid: message.userid, text: edit.text });
      }
      return null;
    }
    if (isActionMessageText(message.text)) return null;
    const deleter = deletedBy.get(message.id);
    if (deleter !== undefined && sameUser(deleter, message.userid)) return null;
    const edited = editedBy.get(message.id);
    return edited && sameUser(edited.userid, message.userid)
      ? { ...message, text: edited.text }
      : message;
  };
}

/** Only own text messages can be edited; photos, files, action and deleted messages cannot. */
export function canEditMessage(
  message: Pick<RawMessage, "userid" | "text" | "photoId" | "fileId">,
  selfUserid: string,
): boolean {
  return (
    sameUser(message.userid, selfUserid) &&
    (message.text?.trim().length ?? 0) > 0 &&
    !message.photoId &&
    !message.fileId &&
    !isActionMessageText(message.text)
  );
}

/** Only own messages can be deleted; action messages cannot. Pass deleted messages in as false. */
export function canDeleteMessage(
  message: Pick<RawMessage, "userid" | "text">,
  selfUserid: string,
): boolean {
  return sameUser(message.userid, selfUserid) && !isActionMessageText(message.text);
}

/** Saving is only allowed when the new text is not empty and differs from the old one. */
export function isEditChange(oldText: string, newText: string): boolean {
  const next = newText.trim();
  return next.length > 0 && next !== oldText.trim();
}

/**
 * Text for previews: the new text of an edit, "Nachricht gelöscht" for a delete, nothing for
 * question and vote events, else unchanged.
 */
export function displayText(text: string | null): string | null {
  if (parseDeleteText(text) !== null) return DELETED_PREVIEW_TEXT;
  if (parseQuestionActionText(text) !== null) return "";
  return parseEditText(text)?.text ?? text;
}
