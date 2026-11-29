import type { OutboxRow, RawMessage } from "../storage/types";
import { applyMessageActions, parseQuestionActionText } from "./message-actions";

/*
 * Questions and upvotes in study rooms: client-side convention, see
 * docs/adr/adr-008_study-room-questions.md. The formats are built and parsed in message-actions.ts.
 * This only decides what this app shows. It is not secure and not enforced by the server.
 */

export type StudyRoomQuestion = {
  /** The question as the chat shows it (newest edit text). */
  message: RawMessage;
  votes: number;
  votedBySelf: boolean;
  isOwn: boolean;
};

/** Failed for a reason other than a missing connection. */
function isFailed(row: OutboxRow): boolean {
  return row.status === "failed" && row.lastError !== "offline";
}

function userKey(userid: string): string {
  return userid.trim().toLowerCase();
}

/**
 * All questions of a chat, most votes first (ties: older question first).
 * `messages` are the stored messages in any order. `pending` are outbox rows of the current user.
 * They count at once (optimistic), also while offline (the outbox sends them later). Rows that
 * failed for another reason do not count until they are sent.
 */
export function collectQuestions(
  messages: readonly RawMessage[],
  selfUserid: string,
  pending: readonly OutboxRow[] = [],
): StudyRoomQuestion[] {
  // Applies edits and deletes (ADR-006/007); deleted messages can no longer be questions.
  const resolved = applyMessageActions(messages);
  const originals = new Map(
    resolved.messages
      .filter((message) => !resolved.deletedIds.has(message.id))
      .map((message) => [message.id, message]),
  );
  const marked = new Map<number, boolean>();
  const votes = new Map<number, Map<string, boolean>>();

  function apply(actorId: string, targetId: number, type: string, actionId: number | null) {
    const original = originals.get(targetId);
    if (original === undefined) return;
    if (actionId !== null && actionId <= original.id) return;
    const isAuthor = userKey(original.userid) === userKey(actorId);
    if (type === "question" || type === "unquestion") {
      if (isAuthor) marked.set(targetId, type === "question");
      return;
    }
    if (isAuthor) return;
    const voters = votes.get(targetId) ?? new Map<string, boolean>();
    voters.set(userKey(actorId), type === "upvote");
    votes.set(targetId, voters);
  }

  const actions = [...messages].sort((a, b) => a.id - b.id);
  for (const message of actions) {
    const action = parseQuestionActionText(message.text);
    if (action !== null) apply(message.userid, action.targetId, action.type, message.id);
  }
  // Outbox rows are newer than every stored message, so they come last, oldest first.
  const queued = pending
    .filter((row) => !isFailed(row))
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const row of queued) {
    const action = parseQuestionActionText(row.text);
    if (action !== null) apply(selfUserid, action.targetId, action.type, null);
  }

  const self = userKey(selfUserid);
  const questions: StudyRoomQuestion[] = [];
  for (const [id, isQuestion] of marked) {
    const message = originals.get(id);
    if (!isQuestion || message === undefined) continue;
    const voters = votes.get(id);
    questions.push({
      message,
      votes: voters ? [...voters.values()].filter(Boolean).length : 0,
      votedBySelf: voters?.get(self) ?? false,
      isOwn: userKey(message.userid) === self,
    });
  }
  return questions.sort((a, b) => b.votes - a.votes || a.message.id - b.message.id);
}

/** Question and vote events that failed to send, not just offline (for "Erneut versuchen"). */
export function failedQuestionActions(pending: readonly OutboxRow[]): OutboxRow[] {
  return pending.filter((row) => isFailed(row) && parseQuestionActionText(row.text) !== null);
}
