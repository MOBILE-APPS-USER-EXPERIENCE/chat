import type { PendingEvent } from "../messaging/strictChat";
import type { OutboxRow } from "../storage/types";

/**
 * Compact identity of the outbox rows for the projection memo: which events are queued, in which
 * state, and with which text. The text is part of the key because an edit of an unsent row
 * rewrites it in place, so the projection must be recomputed even though the row count, the ids
 * and the status stay the same.
 */
export function outboxKey(rows: readonly OutboxRow[]): string {
  return rows
    .map(
      (row) =>
        `${row.clientMessageId}:${row.status}:${row.attempts}:${row.lastError ?? ""}:${
          row.text === null ? "0" : `1${row.text}`
        }`,
    )
    .join(",");
}

/** German text for a stored outbox error code. */
export function describeOutboxError(lastError: string | null): string {
  if (lastError === "offline") return "Keine Verbindung";
  if (lastError === "access_denied") return "Zugriff verweigert";
  if (lastError === "chat_not_found") return "Chat nicht mehr verfügbar";
  return "Senden fehlgeschlagen";
}

/**
 * German text for a failed write of the chat screen. The writer throws plain `Error`s with
 * English messages, so the message itself must never reach the UI.
 */
export function describeSendError(error: unknown): string {
  if (error instanceof Error && error.message === "Chat is read-only") {
    return "Dieser Chat ist schreibgeschützt.";
  }
  if (error instanceof Error && error.message === "Chat is upgrading") {
    return "Der Chat wird gerade in einen strikten Chat umgewandelt. Bitte kurz warten.";
  }
  return "Senden fehlgeschlagen.";
}

/**
 * The failed outbox events of a strict chat that are not message bubbles. Reactions, tags, edits
 * and deletes are already visible through the optimistic overlay, so a failure of one of them is
 * reported by the banner instead of a bubble.
 */
export function failedNonMessageEvents(
  pending: readonly PendingEvent[],
): PendingEvent[] {
  return pending.filter(
    (event) => event.eventType !== "message" && event.status === "failed",
  );
}
