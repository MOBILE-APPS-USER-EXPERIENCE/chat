import { useEffect, useRef, useState } from "react";

import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { OutboxRow } from "../storage/types";

const STORAGE_RETRY_MS = 200;

/** The outbox rows of one chat and the discard action. Writes go through `chatWriter`. */
export function useOutbox(chatId: number): {
  pending: OutboxRow[];
  discard: (clientMessageId: string) => Promise<boolean>;
} {
  const [pending, setPending] = useState<OutboxRow[]>([]);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setPending([]);
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void storage.outbox
        .listByChat(chatId)
        .then((rows) => {
          if (cancelled || id !== requestId.current) return;
          setPending(rows);
        })
        .catch(() => {
          // Keeps the previous list on a read error; the next event or retry tries again.
        });
    };

    load();
    const unsubscribe = storageEvents.subscribeOutbox(chatId, load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribe();
    };
  }, [chatId]);

  const discard = async (clientMessageId: string): Promise<boolean> =>
    syncRuntime.discardOutboxMessage(clientMessageId);

  return { pending, discard };
}
