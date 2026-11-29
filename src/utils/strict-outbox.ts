import type { PendingEvent } from "../messaging/strictChat";

/** German text for a stored outbox error code. */
export function describeOutboxError(lastError: string | null): string {
  if (lastError === "offline") return "Keine Verbindung";
  if (lastError === "access_denied") return "Zugriff verweigert";
  if (lastError === "chat_not_found") return "Chat nicht mehr verfügbar";
  return "Senden fehlgeschlagen";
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
