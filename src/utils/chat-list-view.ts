import { strictInfoOf } from "../envelope";
import type { TimelineItem } from "../envelope";
import type { ChatRow, ProfileRow, RawMessage } from "../storage/types";
import { formatClock } from "./format-date-times";
import { forwardDisplayText } from "./forward-text";
import { displayMessageText } from "./message-text";

/**
 * The chat-list preview of a strict chat, derived from the stored projection state row
 * (ADR-007 section 7). `displayName` is the projected name (a `chat.rename` event changes it
 * without changing the server-side chat name) and is null when the state row has none.
 */
export type StrictChatPreview = {
  text: string;
  author: string;
  time: number;
  displayName?: string | null;
};

/**
 * The name shown in the chat list. A strict chat prefers the projected display name, because a
 * `chat.rename` event changes it without changing the server-side chat name; without a state row
 * (or for a foreign chat) the caller's fallback wins.
 */
export function chatListName(
  strict: boolean,
  strictPreview: StrictChatPreview | null | undefined,
  fallback: string,
): string {
  if (!strict) return fallback;
  return strictPreview?.displayName ?? fallback;
}

/**
 * The time a chat sorts by. The third argument marks a strict chat: `undefined` means "foreign chat,
 * use the newest raw row", `null` means "strict chat without a visible message, use firstSeenAt".
 */
export function chatActivityTime(
  chat: ChatRow,
  latest: RawMessage | undefined,
  strictPreview?: StrictChatPreview | null,
): number {
  if (strictPreview !== undefined) return strictPreview?.time ?? chat.firstSeenAt;
  if (!latest) return chat.firstSeenAt;
  return latest.sentAt ?? latest.receivedAt;
}

export function sortChatsByActivity(
  chats: readonly ChatRow[],
  latestByChat: Record<number, RawMessage>,
  strictPreviewByChat: Record<number, StrictChatPreview | null> = {},
): ChatRow[] {
  // A strict chat sorts by its projection time (or firstSeenAt), never by its newest raw row: that
  // row may be a reaction or a system event and must not move the chat to the top. The times are
  // computed once, because `strictInfoOf` decodes the chat-name header.
  const timeByChat = new Map<number, number>();
  for (const chat of chats) {
    timeByChat.set(
      chat.id,
      strictInfoOf(chat) === null
        ? chatActivityTime(chat, latestByChat[chat.id])
        : chatActivityTime(chat, latestByChat[chat.id], strictPreviewByChat[chat.id] ?? null),
    );
  }
  return [...chats].sort((a, b) => {
    const activityDiff = (timeByChat.get(b.id) ?? 0) - (timeByChat.get(a.id) ?? 0);
    if (activityDiff !== 0) return activityDiff;
    return b.id - a.id;
  });
}

export function previewText(
  message: RawMessage,
  selfUserid: string,
  isDirect: boolean,
): string {
  const body = plainPreviewBody(message);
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
  // ADR-010: never show the forward prefix in a preview.
  const text = forwardDisplayText(displayMessageText(message)).replace(/\s+/g, " ").trim();
  if (text.length > 0) return text;
  if (message.photoId) return "Foto";
  if (message.fileId) return "Datei";
  return "";
}

/**
 * Preview line of a strict chat (ADR-007). The text comes from the projection, never from the raw
 * row, so a reaction, edit or system event cannot become the preview. Own messages are prefixed
 * with "Du: ", other authors in a group chat with their name; a direct chat shows the text only.
 */
export function strictPreview(
  item: Pick<TimelineItem, "author" | "text"> | null,
  selfUserid: string,
  isDirect: boolean,
  profiles: readonly ProfileRow[],
): string {
  if (item === null) return "Noch keine Nachrichten";
  const body = forwardDisplayText(item.text).replace(/\s+/g, " ").trim();
  if (body.length === 0) return "Noch keine Nachrichten";
  if (item.author.toLowerCase() === selfUserid.trim().toLowerCase()) return `Du: ${body}`;
  if (isDirect) return body;
  const profile = profiles.find(
    (row) => row.userid.toLowerCase() === item.author.toLowerCase(),
  );
  const author = profile?.nickname?.trim() || profile?.fullname?.trim() || item.author;
  return `${author}: ${body}`;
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
