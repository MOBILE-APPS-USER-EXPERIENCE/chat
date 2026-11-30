import { messageIdOf } from "../utils/chat-data-view";
import { displayMessageText } from "../utils/message-text";
import { normalizeSearchText } from "../utils/search-text";
import type { MessageRepository } from "./ports";
import type { ChatRow, MessageTagRow, RawMessage } from "./types";

const PAGE_SIZE = 100;

export type MessageSearchHit = {
  chat: ChatRow;
  message: RawMessage;
  tags: string[];
  /** The text the hit matched: the projected text in a strict chat, the display text otherwise. */
  body: string;
};

/** chat id -> message id -> tag display names, built once per search. */
function tagLookup(
  rows: readonly MessageTagRow[],
): Map<number, Map<number, string[]>> {
  const byChat = new Map<number, Map<number, string[]>>();
  for (const row of rows) {
    const messageId = messageIdOf(row.target);
    if (messageId === null) continue;
    const byMessage = byChat.get(row.chatId) ?? new Map<number, string[]>();
    byChat.set(row.chatId, byMessage);
    const displays = byMessage.get(messageId) ?? [];
    byMessage.set(messageId, displays);
    displays.push(row.display);
  }
  return byChat;
}

export async function searchMessages(
  messages: Pick<MessageRepository, "listPage">,
  chats: readonly ChatRow[],
  tags: readonly MessageTagRow[],
  query: string,
  signal?: AbortSignal,
): Promise<MessageSearchHit[]> {
  const term = normalizeSearchText(query);
  const hits: MessageSearchHit[] = [];
  if (!term) return hits;
  const tagsByChat = tagLookup(tags);

  for (const chat of chats) {
    let beforeId: number | undefined;
    const chatTags = tagsByChat.get(chat.id);
    while (!signal?.aborted) {
      const page = await messages.listPage(chat.id, { beforeId, limit: PAGE_SIZE });
      if (signal?.aborted) return [];
      for (const message of page) {
        const messageTags = chatTags?.get(message.id) ?? [];
        const body = displayMessageText(message);
        if (normalizeSearchText(body).includes(term) ||
          messageTags.some((tag) => normalizeSearchText(tag).includes(term))) {
          hits.push({ chat, message, tags: messageTags, body });
        }
      }
      if (page.length < PAGE_SIZE) break;
      beforeId = page[page.length - 1].id;
      // SQLite reads synchronously on some platforms. Yield between pages for typing and scrolling.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (signal?.aborted) return [];
  }

  return hits.sort((a, b) => (b.message.sentAt ?? b.message.receivedAt) - (a.message.sentAt ?? a.message.receivedAt)
    || b.message.id - a.message.id);
}
