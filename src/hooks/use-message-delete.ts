import { useCallback, useState } from "react";

import { syncRuntime } from "../messaging/runtime";
import { buildDeleteText } from "../utils/message-actions";

/** What is being deleted: a sent message (delete message, ADR-007) or a row still in the outbox. */
export type DeleteTarget =
  | { kind: "sent"; id: number }
  | { kind: "pending"; clientMessageId: string };

/**
 * Delete flow for the chat screen: `request` opens the confirmation, `confirm` deletes.
 * - Sent message: queues `[delete:<id>]` in the outbox. Sending, retries and offline behaviour are
 *   the existing outbox behaviour; the original bubble shows that state.
 * - Outbox row: removed with the existing discard function; nothing is sent.
 */
export function useMessageDelete(chatId: number) {
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const [failed, setFailed] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();

  const request = useCallback((next: DeleteTarget) => setTarget(next), []);
  const cancel = useCallback(() => setTarget(null), []);

  const run = useCallback(
    async (next: DeleteTarget) => {
      setDeleting(true);
      setError(undefined);
      setFailed(null);
      try {
        if (next.kind === "sent") {
          await syncRuntime.enqueueMessage(chatId, buildDeleteText(next.id));
        } else if (!(await syncRuntime.discardOutboxMessage(next.clientMessageId))) {
          throw new Error(
            "Die Nachricht wird gerade gesendet. Lösche sie, sobald sie angekommen ist.",
          );
        }
      } catch (caughtError) {
        setFailed(next);
        setError(
          caughtError instanceof Error ? caughtError.message : "Löschen fehlgeschlagen.",
        );
      } finally {
        setDeleting(false);
      }
    },
    [chatId],
  );

  /** Closes the confirmation and deletes the requested message. */
  const confirm = useCallback(() => {
    if (target === null) return;
    setTarget(null);
    void run(target);
  }, [run, target]);

  /** Tries the last failed delete again. */
  const retry = useCallback(() => {
    if (failed !== null) void run(failed);
  }, [failed, run]);

  const dismissError = useCallback(() => {
    setFailed(null);
    setError(undefined);
  }, []);

  return { target, deleting, error, request, cancel, confirm, retry, dismissError };
}
