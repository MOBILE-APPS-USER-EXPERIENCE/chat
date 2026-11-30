import { useCallback, useState } from "react";

import { chatWriter } from "../messaging/runtime";
import { isEditChange, type EditTarget } from "../utils/message-actions";

/** German text for a row that is being sent right now. */
const BUSY_MESSAGE = "Die Nachricht wird gerade gesendet. Versuche es gleich noch einmal.";
/** German text for a row that left the outbox while the edit was open. */
const GONE_MESSAGE = "Die Nachricht wurde inzwischen gesendet. Bearbeite sie über das Menü.";

/**
 * Edit mode of the chat composer (ADR-008). A sent message becomes an `edit` event through
 * `ChatWriter`; a row that is still in the outbox is rewritten in place, so only the final text is
 * ever sent. The error texts are fixed German strings and never contain the message text.
 */
export function useMessageEdit(chatId: number): {
  target: EditTarget | null;
  saving: boolean;
  error: string | undefined;
  start: (next: EditTarget) => void;
  cancel: () => void;
  save: (newText: string) => Promise<boolean>;
} {
  const [target, setTarget] = useState<EditTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const start = useCallback((next: EditTarget) => {
    setTarget(next);
    setError(undefined);
  }, []);

  const cancel = useCallback(() => {
    setTarget(null);
    setError(undefined);
  }, []);

  /** Saves the new text. True when the edit is stored (queued as an event or rewritten in place). */
  const save = useCallback(
    async (newText: string): Promise<boolean> => {
      if (target === null || !isEditChange(target.text, newText)) return false;
      setSaving(true);
      setError(undefined);
      try {
        if (target.kind === "event") {
          await chatWriter.editMessage(chatId, target.target, newText);
        } else {
          const result = await chatWriter.editPendingMessage(
            chatId,
            target.clientMessageId,
            newText,
          );
          if (result === "busy") {
            setError(BUSY_MESSAGE);
            return false;
          }
          if (result === "gone") {
            setError(GONE_MESSAGE);
            return false;
          }
        }
        setTarget(null);
        return true;
      } catch {
        setError("Speichern fehlgeschlagen.");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [chatId, target],
  );

  return { target, saving, error, start, cancel, save };
}
