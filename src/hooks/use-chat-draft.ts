import { useCallback, useEffect, useRef, useState } from "react";

import { localData, syncRuntime } from "../messaging/runtime";

const STORAGE_RETRY_MS = 200;

/** Loads and persists the composer draft in the per-chat device-only setting. */
export function useChatDraft(chatId: number): {
  draft: string;
  loading: boolean;
  error: string | undefined;
  saveDraft: (value: string) => void;
  clearDraft: () => Promise<void>;
} {
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const edited = useRef(false);
  const requestId = useRef(0);
  const writeVersion = useRef(0);
  const writeQueue = useRef(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    edited.current = false;

    const load = (): void => {
      if (syncRuntime.getAccountStorage() === null) {
        if (!cancelled) retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        return;
      }

      const current = ++requestId.current;
      void localData
        .readChatSetting(chatId, "draft")
        .then((value) => {
          if (cancelled || current !== requestId.current) return;
          if (!edited.current) setDraft(typeof value === "string" ? value : "");
          setLoading(false);
        })
        .catch((caughtError: unknown) => {
          if (cancelled || current !== requestId.current) return;
          console.warn("Loading the chat draft failed.", caughtError);
          setError("Entwurf konnte nicht geladen werden.");
          setLoading(false);
        });
    };

    load();
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [chatId]);

  const enqueueWrite = useCallback(
    (value: string): Promise<void> => {
      const write = writeQueue.current.then(() =>
        localData.writeChatSetting(chatId, "draft", value),
      );
      writeQueue.current = write.then(
        () => undefined,
        () => undefined,
      );
      return write;
    },
    [chatId],
  );

  const saveDraft = useCallback(
    (value: string): void => {
      edited.current = true;
      setDraft(value);
      const version = ++writeVersion.current;
      void enqueueWrite(value).then(
        () => {
          if (version === writeVersion.current) setError(undefined);
        },
        (caughtError: unknown) => {
          if (version !== writeVersion.current) return;
          console.warn("Saving the chat draft failed.", caughtError);
          setError("Entwurf konnte nicht gespeichert werden.");
        },
      );
    },
    [enqueueWrite],
  );

  const clearDraft = useCallback(async (): Promise<void> => {
    edited.current = true;
    setDraft("");
    const version = ++writeVersion.current;
    try {
      await enqueueWrite("");
      if (version === writeVersion.current) setError(undefined);
    } catch (caughtError: unknown) {
      if (version === writeVersion.current) {
        console.warn("Clearing the chat draft failed.", caughtError);
        setError("Entwurf konnte nicht gelöscht werden.");
      }
    }
  }, [enqueueWrite]);

  return { draft, loading, error, saveDraft, clearDraft };
}
