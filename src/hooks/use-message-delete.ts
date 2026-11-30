import { useCallback, useState } from "react";

import { chatWriter, syncRuntime } from "../messaging/runtime";
import type { DeleteTarget } from "../utils/message-actions";

/** German text for a row that is being sent right now. */
const BUSY_MESSAGE = "Die Nachricht wird gerade gesendet. Versuche es gleich noch einmal.";

/**
 * Delete flow of the chat screen (ADR-008): `request` opens the confirmation, `confirm` deletes.
 * A sent message becomes a `delete` event through `ChatWriter`; a row that is still in the outbox
 * is discarded with the existing outbox discard, so nothing is posted. The error texts are fixed
 * German strings and never contain the message text.
 */
export function useMessageDelete(chatId: number): {
  target: DeleteTarget | null;
  deleting: boolean;
  error: string | undefined;
  request: (next: DeleteTarget) => void;
  cancel: () => void;
  confirm: () => void;
  retry: () => void;
} {
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const [failed, setFailed] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();

  const request = useCallback((next: DeleteTarget) => {
    setTarget(next);
    setError(undefined);
  }, []);

  const cancel = useCallback(() => setTarget(null), []);

  const run = useCallback(
    async (next: DeleteTarget) => {
      setDeleting(true);
      setError(undefined);
      setFailed(null);
      try {
        if (next.kind === "event") {
          await chatWriter.deleteMessage(chatId, next.target);
        } else if (!(await syncRuntime.discardOutboxMessage(next.clientMessageId))) {
          setFailed(next);
          setError(BUSY_MESSAGE);
        }
      } catch {
        setFailed(next);
        setError("Löschen fehlgeschlagen.");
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

  return { target, deleting, error, request, cancel, confirm, retry };
}
