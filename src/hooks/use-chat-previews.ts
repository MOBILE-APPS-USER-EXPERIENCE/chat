import { useEffect, useRef, useState } from "react";

import { PROJECTION_VERSION } from "../messaging/projectionService";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { StrictChatPreview } from "../utils/chat-list-view";
import { selectUserVisibleChats } from "../utils/chat-lists";
import { keepIfEqual } from "../utils/keep-if-equal";

const STORAGE_RETRY_MS = 200;

/**
 * Chat-list data of the account: the stored projection state of every chat (ADR-007 section 7).
 *
 * A chat is never projected here. The projection service writes the state row
 * (`chat_projection`) after every rebuild, so the list reads its preview, display name and
 * account-specific unread count from that row.
 * A chat without a state row, or with a row written by an older `PROJECTION_VERSION`, has no
 * preview yet (`null`): the list falls back to `firstSeenAt` and "Noch keine Nachrichten".
 */
export function useChatPreviews(): {
  previewByChat: Record<number, StrictChatPreview | null>;
  loading: boolean;
} {
  const [previewByChat, setPreviewByChat] = useState<Record<number, StrictChatPreview | null>>({});
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setPreviewByChat({});
          setLoading(true);
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void Promise.all([storage.chats.list(), storage.chatProjections.listAll()])
        .then(([chats, states]) => {
          if (cancelled || id !== requestId.current) return;
          const stateByChat = new Map(states.map((state) => [state.chatId, state]));
          const next: Record<number, StrictChatPreview | null> = {};
          for (const chat of selectUserVisibleChats(chats)) {
            const state = stateByChat.get(chat.id);
            next[chat.id] =
              state === undefined ||
                state.version !== PROJECTION_VERSION ||
                state.lastVisibleId === null ||
                state.lastTime === null
                ? null
                : {
                  text: state.lastText ?? "",
                  author: state.lastAuthor ?? "",
                  time: state.lastTime,
                  unreadCount: state.unreadCount,
                  displayName: state.displayName,
                };
          }
          setPreviewByChat((previous) => keepIfEqual(previous, next));
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled && id === requestId.current) setLoading(false);
        });
    };

    load();
    const unsubscribeChats = storageEvents.subscribeChats(load);
    // A finished rebuild changes the state row without a new chat row.
    const unsubscribeChatData = storageEvents.subscribeAnyChatData(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeChats();
      unsubscribeChatData();
    };
  }, []);

  return { previewByChat, loading };
}
