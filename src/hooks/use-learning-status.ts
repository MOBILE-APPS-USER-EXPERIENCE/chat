import { useCallback, useEffect, useRef, useState } from "react";

import { localData, storageEvents, syncRuntime } from "../messaging/runtime";
import {
  parseLearningStatus,
  type LearningStatus,
} from "../utils/learning-status";

const STORAGE_RETRY_MS = 200;

/**
 * Loads the learning status of the signed-in account from the account settings table (ADR-006
 * class B). It reloads on every account-settings event, so a save on another screen is visible
 * without a focus effect.
 */
export function useLearningStatus(): {
  status: LearningStatus | null;
  loading: boolean;
  error: string | undefined;
  save: (status: LearningStatus) => Promise<void>;
} {
  const [status, setStatus] = useState<LearningStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      if (syncRuntime.getAccountStorage() === null) {
        if (!cancelled) {
          setStatus(null);
          setLoading(true);
          // Storage opens asynchronously right after sign-in; retry briefly until it is ready.
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void localData
        .readAccountSetting("learning_status")
        .then((value) => {
          if (cancelled || id !== requestId.current) return; // a later request already won
          setStatus(parseLearningStatus(value));
          setError(undefined);
          setLoading(false);
        })
        .catch((caughtError: unknown) => {
          if (cancelled || id !== requestId.current) return;
          console.warn("Loading the learning status failed.", caughtError);
          setError("Lernstatus konnte nicht geladen werden.");
          setLoading(false);
        });
    };

    load();
    const unsubscribe = storageEvents.subscribeAccountSettings(load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribe();
    };
  }, []);

  const save = useCallback(async (next: LearningStatus) => {
    await localData.writeAccountSetting("learning_status", next);
    setStatus(next);
  }, []);

  return { status, loading, error, save };
}
