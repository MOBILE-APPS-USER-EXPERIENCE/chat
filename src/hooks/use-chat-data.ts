import { useEffect, useRef, useState } from "react";

import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { MessageReactionRow, MessageTagRow } from "../storage/types";
import { keepIfEqual } from "../utils/keep-if-equal";

const STORAGE_RETRY_MS = 200;

/**
 * Reads the local tags and reactions of one chat from the account storage (ADR-006). Reloads on
 * every chat-data event of that chat and on chat snapshot changes (a purged chat loses its rows).
 */
export function useChatData(chatId: number): {
  tags: MessageTagRow[];
  reactions: MessageReactionRow[];
  loading: boolean;
  error: boolean;
} {
  const [tags, setTags] = useState<MessageTagRow[]>([]);
  const [reactions, setReactions] = useState<MessageReactionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setTags([]);
          setReactions([]);
          setLoading(true);
          // Storage opens asynchronously right after sign-in; retry briefly until it is ready
          // instead of waiting indefinitely for an event that may never fire while offline.
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void Promise.all([
        storage.messageTags.listByChat(chatId),
        storage.messageReactions.listByChat(chatId),
      ])
        .then(([tagRows, reactionRows]) => {
          if (cancelled || id !== requestId.current) return; // a later request already won
          setTags((previous) => keepIfEqual(previous, tagRows));
          setReactions((previous) => keepIfEqual(previous, reactionRows));
          setError(false);
          setLoading(false);
        })
        .catch(() => {
          // Keeps the previous rows on a read error; the next event or retry tries again.
          if (!cancelled && id === requestId.current) {
            setError(true);
            setLoading(false);
          }
        });
    };

    load();
    const unsubscribeChatData = storageEvents.subscribeChatData(chatId, load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeChatData();
      unsubscribeChats();
    };
  }, [chatId]);

  return { tags, reactions, loading, error };
}
