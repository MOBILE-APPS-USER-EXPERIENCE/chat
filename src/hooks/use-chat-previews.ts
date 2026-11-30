import { useEffect, useRef, useState } from "react";

import { projectChat, strictInfoOf } from "../envelope";
import { lastVisibleMessage, toProjectionInput } from "../messaging/strictChat";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { RawMessage } from "../storage/types";
import type { StrictChatPreview } from "../utils/chat-list-view";
import { keepIfEqual } from "../utils/keep-if-equal";

const STORAGE_RETRY_MS = 200;

/**
 * One cached strict-chat preview. `latestId`, `membersKey` and `upgradeKey` identify the input the
 * projection was built from, so a chat is only re-projected when its newest raw row, its member
 * list or its detected upgrade changed.
 */
type StrictCacheEntry = {
  latestId: number;
  membersKey: string;
  upgradeKey: number;
  preview: StrictChatPreview | null;
};

export function useChatPreviews(): {
  latestByChat: Record<number, RawMessage>;
  strictPreviewByChat: Record<number, StrictChatPreview | null>;
  loading: boolean;
} {
  const [latestByChat, setLatestByChat] = useState<Record<number, RawMessage>>({});
  const [strictPreviewByChat, setStrictPreviewByChat] = useState<
    Record<number, StrictChatPreview | null>
  >({});
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const strictCache = useRef<Map<number, StrictCacheEntry>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Projects every strict chat whose newest raw id or member list changed since the cached value.
     * Foreign chats are skipped: their preview stays the raw latest row. A chat that is no longer
     * strict (or no longer present) is dropped from the cache and from the result.
     */
    const loadStrictPreviews = async (
      latest: Record<number, RawMessage>,
      isCurrent: () => boolean,
    ): Promise<Record<number, StrictChatPreview | null>> => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) return {};
      const chats = await storage.chats.list();
      const result: Record<number, StrictChatPreview | null> = {};
      const seen = new Set<number>();
      for (const chat of chats) {
        if (!isCurrent()) return result;
        if (strictInfoOf(chat) === null) continue;
        seen.add(chat.id);
        const latestId = latest[chat.id]?.id ?? 0;
        const members = await storage.chats.listMembers(chat.id);
        const membersKey = JSON.stringify(members);
        const upgradeKey = chat.strictUpgrade?.fromId ?? 0;
        const cached = strictCache.current.get(chat.id);
        if (
          cached !== undefined &&
          cached.latestId === latestId &&
          cached.membersKey === membersKey &&
          cached.upgradeKey === upgradeKey
        ) {
          result[chat.id] = cached.preview;
          continue;
        }
        const rows = await storage.messages.listAll(chat.id);
        const projection = projectChat(
          toProjectionInput({ chat, members, rows, selfUserid: null }),
        );
        const item = lastVisibleMessage(projection);
        const row = item === null ? undefined : rows.find((entry) => entry.id === item.serverId);
        const preview: StrictChatPreview | null =
          item === null
            ? null
            : {
                text: item.text ?? "",
                author: item.author,
                time: row === undefined ? chat.firstSeenAt : row.sentAt ?? row.receivedAt,
              };
        if (!isCurrent()) return result;
        strictCache.current.set(chat.id, { latestId, membersKey, upgradeKey, preview });
        result[chat.id] = preview;
      }
      for (const chatId of [...strictCache.current.keys()]) {
        if (!seen.has(chatId)) strictCache.current.delete(chatId);
      }
      return result;
    };

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setLatestByChat({});
          setStrictPreviewByChat({});
          setLoading(true);
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      const isCurrent = (): boolean => !cancelled && id === requestId.current;
      void storage.messages
        .listLatestPerChat()
        .then(async (rows) => {
          if (!isCurrent()) return;
          const next: Record<number, RawMessage> = {};
          for (const message of rows) next[message.chatId] = message;
          setLatestByChat((previous) => keepIfEqual(previous, next));
          const strict = await loadStrictPreviews(next, isCurrent);
          if (!isCurrent()) return;
          setStrictPreviewByChat((previous) => keepIfEqual(previous, strict));
          setLoading(false);
        })
        .catch(() => {
          if (isCurrent()) setLoading(false);
        });
    };

    load();
    const unsubscribeMessages = storageEvents.subscribeAnyMessages(load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeMessages();
      unsubscribeChats();
    };
  }, []);

  return { latestByChat, strictPreviewByChat, loading };
}
