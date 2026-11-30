import { useEffect, useState } from "react";

import { localData, storageEvents, syncRuntime } from "../messaging/runtime";
import { parseChatMark, type ChatMark } from "../utils/chat-permissions";

const STORAGE_RETRY_MS = 200;

/**
 * A device-only chat mark (ADR-006 class C) of the given chats: `hidden` ("Chat löschen" on this
 * device) or `left` (left in this app). Reloads on every chat-data or chat-list event, so a
 * change is visible at once.
 */
export function useChatMarks(
  chatIds: readonly number[],
  mark: "hidden" | "left",
): ReadonlyMap<number, ChatMark> {
  const [marks, setMarks] = useState<ReadonlyMap<number, ChatMark>>(new Map());
  const key = chatIds.join(",");

  useEffect(() => {
    const ids = key === "" ? [] : key.split(",").map(Number);
    let cancelled = false;
    let request = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      if (syncRuntime.getAccountStorage() === null) {
        // Storage opens asynchronously right after sign-in; retry briefly until it is ready.
        if (!cancelled) retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        return;
      }
      const current = ++request;
      void Promise.all(ids.map(async (id) => [id, parseChatMark(await localData.readChatSetting(id, mark))] as const))
        .then((entries) => {
          if (cancelled || current !== request) return;
          const next = new Map<number, ChatMark>();
          for (const [id, value] of entries) if (value !== null) next.set(id, value);
          setMarks(next);
        })
        .catch((caughtError: unknown) => {
          // Keeps the previous marks; the next event tries again. Nothing is lost on screen.
          console.warn(`Loading chat marks (${mark}) failed.`, caughtError);
        });
    };

    load();
    const unsubscribeData = storageEvents.subscribeAnyChatData(load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeData();
      unsubscribeChats();
    };
  }, [key, mark]);

  return marks;
}
