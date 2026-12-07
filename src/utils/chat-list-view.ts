import type { TimelineItem } from "../envelope";
import type { ChatRow, ProfileRow } from "../storage/types";
import { formatClock } from "./format-date-times";
import { forwardDisplayText } from "./forward-text";

/**
 * The chat-list summary of a chat, derived from the stored projection state row (ADR-007
 * section 7). `displayName` is the projected name (a `chat.rename` event changes it without
 * changing the server-side name) and is null when the state row has none.
 */
export type StrictChatPreview = {
  text: string;
  author: string;
  time: number;
  unreadCount: number;
  displayName?: string | null;
};

/**
 * The name shown in the chat list. A direct chat always shows the fallback (the other member);
 * other chats prefer the projected display name.
 */
export function chatListName(
  isDirect: boolean,
  preview: StrictChatPreview | null | undefined,
  fallback: string,
): string {
  if (isDirect) return fallback;
  return preview?.displayName ?? fallback;
}

/** The time a chat sorts by: the projected preview time, else `firstSeenAt`. */
export function chatActivityTime(
  chat: ChatRow,
  preview?: StrictChatPreview | null,
): number {
  return preview?.time ?? chat.firstSeenAt;
}

export function sortChatsByActivity(
  chats: readonly ChatRow[],
  previewByChat: Record<number, StrictChatPreview | null> = {},
): ChatRow[] {
  // Sorting by the projection time (never by the newest raw row) keeps reactions and system
  // events from moving a chat to the top.
  return [...chats].sort((a, b) => {
    const diff =
      chatActivityTime(b, previewByChat[b.id]) - chatActivityTime(a, previewByChat[a.id]);
    return diff !== 0 ? diff : b.id - a.id;
  });
}

/**
 * Preview line of a chat. The text comes from the projection, never from the raw row. Own
 * messages are prefixed with "Du: ", other authors in a group with their name; a direct chat
 * shows the text only.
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
