import { decodeText, validateEvent } from "../envelope";
import type { ChatRow, RawMessage } from "../storage/types";
import { formatClock } from "./format-date-times";
import { displayMessageText } from "./message-text";

export function chatActivityTime(chat: ChatRow, latest: RawMessage | undefined): number {
  if (!latest) return chat.firstSeenAt;
  return latest.sentAt ?? latest.receivedAt;
}

export function sortChatsByActivity(
  chats: readonly ChatRow[],
  latestByChat: Record<number, RawMessage>,
): ChatRow[] {
  return [...chats].sort((a, b) => {
    const activityDiff =
      chatActivityTime(b, latestByChat[b.id]) -
      chatActivityTime(a, latestByChat[a.id]);
    if (activityDiff !== 0) return activityDiff;
    return b.id - a.id;
  });
}

export function previewText(
  message: RawMessage,
  selfUserid: string,
  isDirect: boolean,
  strict = false,
): string {
  const body = strict ? strictPreviewBody(message) : plainPreviewBody(message);
  if (body.length === 0) return "";

  if (message.userid.toLowerCase() === selfUserid.trim().toLowerCase()) {
    return `Du: ${body}`;
  }
  if (!isDirect) {
    const author = message.userNick?.trim() || message.userid;
    return `${author}: ${body}`;
  }
  return body;
}

function plainPreviewBody(message: RawMessage): string {
  const text = displayMessageText(message).replace(/\s+/g, " ").trim();
  if (text.length > 0) return text;
  if (message.photoId) return "Foto";
  if (message.fileId) return "Datei";
  return "";
}

/**
 * Preview of a strict chat (ADR-007). The stored text is an envelope, so the raw string must never
 * reach the list. Only a valid `message` event has a preview text; every other row (reaction, edit,
 * system event, plain or broken text) is summarised as activity.
 */
function strictPreviewBody(message: RawMessage): string {
  if (message.text === null) return "Neue Aktivität";
  const decoded = decodeText(message.text);
  if (!decoded.ok) return "Neue Aktivität";
  const validated = validateEvent(decoded.event);
  if (!validated.ok || !validated.known || validated.event.type !== "message") {
    return "Neue Aktivität";
  }
  const text = validated.event.payload.text.replace(/\s+/g, " ").trim();
  return text.length > 0 ? text : "Neue Aktivität";
}

export function formatChatListTime(epochMs: number, nowMs: number): string {
  const date = new Date(epochMs);
  const now = new Date(nowMs);

  const localDay = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((localDay(now) - localDay(date)) / 86_400_000);

  if (dayDiff === 0) return formatClock(epochMs);
  if (dayDiff === 1) return "Gestern";
  if (dayDiff >= 2 && dayDiff <= 6) {
    const weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
    return weekdays[(date.getDay() + 6) % 7];
  }
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear()).slice(-2);
  return `${day}.${month}.${year}`;
}
