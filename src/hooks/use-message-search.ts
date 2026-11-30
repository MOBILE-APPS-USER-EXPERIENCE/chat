import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { strictInfoOf } from "@/envelope";
import { projectChatMemoized } from "@/messaging/projectionMemo";
import { searchStrictChat } from "@/messaging/strictSearch";
import { toProjectionInput } from "@/messaging/strictChat";
import { storageEvents, syncRuntime } from "@/messaging/runtime";
import { searchMessages, type MessageSearchHit } from "@/storage/searchMessages";
import type { ChatRow, MessageTagRow, ProfileRow } from "@/storage/types";
import { chatDisplayName } from "@/utils/chat-actions";
import { searchableChatName } from "@/utils/chat-lists";
import { normalizeSearchText } from "@/utils/search-text";

export type ChatSearchHit = { chat: ChatRow; name: string };

export function useMessageSearch(accountId: string | undefined, query: string, options?: {
  chatId?: number;
  profiles?: readonly ProfileRow[];
  selfUserid?: string;
}) {
  const { chatId, profiles, selfUserid = "" } = options ?? {};
  const term = normalizeSearchText(query);
  const key = JSON.stringify([accountId, chatId, term]);
  const [result, setResult] = useState<{ key: string; hits: MessageSearchHit[]; chats: ChatSearchHit[]; error?: boolean }>();

  useFocusEffect(useCallback(() => {
    if (!accountId || !term) return;
    const abort = new AbortController();
    let searching = false;
    let refreshPending = false;
    let awaitingStorage = true;
    let timer: ReturnType<typeof setTimeout>;

    async function search() {
      searching = true;
      try {
        const storage = syncRuntime.getAccountStorage();
        if (!storage) {
          awaitingStorage = true;
          if (!abort.signal.aborted) setResult({ key, hits: [], chats: [], error: true });
          return;
        }
        awaitingStorage = false;
        const chats = chatId === undefined
          ? await storage.chats.list({ joined: true })
          : [await storage.chats.get(chatId)].filter((chat) => chat !== null);
        const chatHits: ChatSearchHit[] = [];
        if (chatId === undefined) {
          for (const chat of chats) {
            if (abort.signal.aborted) return;
            const members = chat.directchat ? await storage.chats.listMembers(chat.id) : [];
            const name = chatDisplayName({ chat, members, profiles: profiles ?? [], selfUserid });
            // A strict chat's raw name carries the envelope header; only the display name is
            // searchable. A foreign chat keeps its raw name.
            if (normalizeSearchText(name).includes(term) || normalizeSearchText(searchableChatName(chat)).includes(term)) {
              chatHits.push({ chat, name });
            }
          }
          chatHits.sort((a, b) => a.name.localeCompare(b.name, "de"));
        }
        const tags = await storage.messageTags.listAll();
        const tagsByChat = new Map<number, MessageTagRow[]>();
        for (const row of tags) {
          const rows = tagsByChat.get(row.chatId) ?? [];
          tagsByChat.set(row.chatId, rows);
          rows.push(row);
        }
        const hits: MessageSearchHit[] = [];
        const foreign: ChatRow[] = [];
        for (const chat of chats) {
          if (abort.signal.aborted) return;
          if (strictInfoOf(chat) === null) {
            foreign.push(chat);
            continue;
          }
          const [members, rows] = await Promise.all([
            storage.chats.listMembers(chat.id),
            storage.messages.listAll(chat.id),
          ]);
          // The projection is memoised, so typing does not re-project every strict chat.
          const projection = projectChatMemoized({
            chat,
            members,
            rows,
            selfUserid,
            input: toProjectionInput({ chat, members, rows, selfUserid }),
          });
          hits.push(...searchStrictChat({
            chat,
            projection,
            rows,
            tags: tagsByChat.get(chat.id) ?? [],
            term,
          }));
        }
        hits.push(...await searchMessages(storage.messages, foreign, tags, term, abort.signal));
        hits.sort((a, b) =>
          (b.message.sentAt ?? b.message.receivedAt) - (a.message.sentAt ?? a.message.receivedAt)
          || b.message.id - a.message.id);
        if (!abort.signal.aborted) setResult({ key, hits, chats: chatHits });
      } catch {
        if (!abort.signal.aborted) setResult({ key, hits: [], chats: [], error: true });
      } finally {
        searching = false;
        if (refreshPending && !abort.signal.aborted) {
          refreshPending = false;
          schedule();
        }
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (searching) {
        refreshPending = true;
        return;
      }
      timer = setTimeout(() => { void search(); }, 180);
    }

    schedule();
    const unsubscribeStatus = syncRuntime.subscribeStatus(() => { if (awaitingStorage) schedule(); });
    const unsubscribeChats = storageEvents.subscribeChats(schedule);
    const unsubscribeMessages = chatId === undefined
      ? storageEvents.subscribeAnyMessages(schedule)
      : storageEvents.subscribeMessages(chatId, schedule);
    // Tag changes must update the results without leaving the screen.
    const unsubscribeChatData = chatId === undefined
      ? storageEvents.subscribeAnyChatData(schedule)
      : storageEvents.subscribeChatData(chatId, schedule);
    return () => {
      abort.abort();
      clearTimeout(timer);
      unsubscribeStatus();
      unsubscribeChats();
      unsubscribeMessages();
      unsubscribeChatData();
    };
  }, [accountId, chatId, key, profiles, selfUserid, term]));

  return result?.key === key ? result : undefined;
}
