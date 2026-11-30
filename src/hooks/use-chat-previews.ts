import { useEffect, useRef, useState } from "react";

import { strictInfoOf } from "../envelope";
import { PROJECTION_VERSION } from "../messaging/projectionService";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { RawMessage } from "../storage/types";
import type { StrictChatPreview } from "../utils/chat-list-view";
import { keepIfEqual } from "../utils/keep-if-equal";

const STORAGE_RETRY_MS = 200;

/**
 * Chat-list data of the account: the newest raw row per chat (foreign chats) and the stored
 * projection state of every strict chat (ADR-007 section 7).
 *
 * A strict chat is never projected here. The projection service writes the state row
 * (`chat_projection`) after every rebuild, so the list reads `last_*` and `display_name` from it
 * instead of loading and projecting the whole log of every strict chat. A chat without a state
 * row, or with a row written by an older `PROJECTION_VERSION`, has no preview yet: the list falls
 * back to `firstSeenAt` and "Noch keine Nachrichten" until the rebuild has run.
 */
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

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Builds the strict previews from the stored state rows. Only chats that are strict right now
     * get an entry; a chat that is no longer strict (or no longer present) is dropped.
     */
    const loadStrictPreviews = async (
      isCurrent: () => boolean,
    ): Promise<Record<number, StrictChatPreview | null>> => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) return {};
      const [chats, states] = await Promise.all([
        storage.chats.list(),
        storage.chatProjections.listAll(),
      ]);
      if (!isCurrent()) return {};
      const stateByChat = new Map(states.map((state) => [state.chatId, state]));
      const result: Record<number, StrictChatPreview | null> = {};
      for (const chat of chats) {
        if (strictInfoOf(chat) === null) continue;
        const state = stateByChat.get(chat.id);
        if (state === undefined || state.version !== PROJECTION_VERSION) {
          result[chat.id] = null;
          continue;
        }
        result[chat.id] =
          state.lastVisibleId === null || state.lastTime === null
            ? null
            : {
                text: state.lastText ?? "",
                author: state.lastAuthor ?? "",
                time: state.lastTime,
                displayName: state.displayName,
              };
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
          const strict = await loadStrictPreviews(isCurrent);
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
    // A finished rebuild changes the state row without a new message or chat row.
    const unsubscribeChatData = storageEvents.subscribeAnyChatData(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeMessages();
      unsubscribeChats();
      unsubscribeChatData();
    };
  }, []);

  return { latestByChat, strictPreviewByChat, loading };
}
