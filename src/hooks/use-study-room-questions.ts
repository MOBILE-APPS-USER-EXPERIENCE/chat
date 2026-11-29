import { useCallback, useEffect, useMemo, useState } from "react";

import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { OutboxRow, RawMessage } from "../storage/types";
import { buildQuestionActionText, type QuestionActionType } from "../utils/message-actions";
import {
  collectQuestions,
  failedQuestionActions,
  type StudyRoomQuestion,
} from "../utils/study-room-questions";

const PAGE_SIZE = 200;

/**
 * Questions and upvotes of a study room (ADR-008). Reads all locally stored messages of the
 * chat, not only the loaded page, because votes are newer messages than their question.
 * `pending` is the chat's outbox; queued events count at once. Does nothing when `enabled` is false.
 */
export function useStudyRoomQuestions(
  chatId: number,
  selfUserid: string,
  pending: readonly OutboxRow[],
  enabled: boolean,
) {
  const [stored, setStored] = useState<RawMessage[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sendError, setSendError] = useState<{ type: QuestionActionType; targetId: number } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let request = 0;
    async function load() {
      const current = ++request;
      try {
        const storage = syncRuntime.getAccountStorage();
        if (storage === null) throw new Error("Account storage is unavailable");
        const all: RawMessage[] = [];
        let beforeId: number | undefined;
        for (;;) {
          const page = await storage.messages.listPage(chatId, { beforeId, limit: PAGE_SIZE });
          all.push(...page);
          if (page.length < PAGE_SIZE) break;
          beforeId = page[page.length - 1].id;
        }
        if (!cancelled && current === request) {
          setStored(all);
          setLoadFailed(false);
        }
      } catch {
        if (!cancelled && current === request) setLoadFailed(true);
      }
    }
    const refresh = () => { void load(); };
    refresh();
    const unsubscribe = storageEvents.subscribeMessages(chatId, refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [chatId, enabled]);

  const questions = useMemo<StudyRoomQuestion[]>(
    () => (enabled ? collectQuestions(stored, selfUserid, pending) : []),
    [enabled, stored, selfUserid, pending],
  );
  const byId = useMemo(
    () => new Map(questions.map((question) => [question.message.id, question])),
    [questions],
  );
  const failed = useMemo(() => (enabled ? failedQuestionActions(pending) : []), [enabled, pending]);

  const send = useCallback(async (type: QuestionActionType, targetId: number) => {
    setSendError(null);
    try {
      await syncRuntime.enqueueMessage(chatId, buildQuestionActionText(type, targetId));
    } catch {
      setSendError({ type, targetId });
    }
  }, [chatId]);

  /** Marks an own message as a question, or takes the mark back. */
  const toggleQuestion = useCallback(
    (message: RawMessage) => send(byId.has(message.id) ? "unquestion" : "question", message.id),
    [byId, send],
  );

  /** Sets or takes back the current user's vote on someone else's question. */
  const toggleVote = useCallback(
    (question: StudyRoomQuestion) => send(question.votedBySelf ? "unvote" : "upvote", question.message.id),
    [send],
  );

  /** Tries a failed event again: a failed enqueue, or failed rows in the outbox. */
  const retry = useCallback(async () => {
    if (sendError !== null) await send(sendError.type, sendError.targetId);
    if (failed.length > 0) await syncRuntime.flushOutbox(chatId);
  }, [sendError, failed.length, send, chatId]);

  const error = loadFailed
    ? "Fragen konnten nicht geladen werden."
    : sendError !== null || failed.length > 0
      ? "Frage oder Stimme konnte nicht gesendet werden."
      : undefined;

  return { questions, byId, error, toggleQuestion, toggleVote, retry };
}
