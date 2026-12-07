import { useCallback, useEffect, useRef, useState } from "react";

import { localData, storageEvents, syncRuntime } from "../messaging/runtime";
import {
  parseCourseSelections,
  type CourseKind,
  type CourseSelection,
  type CourseSelections,
} from "../utils/course-chat-name";

const STORAGE_RETRY_MS = 200;

/**
 * The chosen Studiengang + Modul for lecture and lab chats, stored per account in the
 * `course_selection` setting (ADR-006 class B). Same loading pattern as `useLearningStatus`.
 */
export function useCourseSelection(): {
  selections: CourseSelections;
  loading: boolean;
  error: string | undefined;
  save: (kind: CourseKind, selection: CourseSelection) => Promise<void>;
} {
  const [selections, setSelections] = useState<CourseSelections>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (): void => {
      if (syncRuntime.getAccountStorage() === null) {
        if (!cancelled) {
          setLoading(true);
          // Storage opens asynchronously right after sign-in; retry briefly until it is ready.
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void localData
        .readAccountSetting("course_selection")
        .then((value) => {
          if (cancelled || id !== requestId.current) return; // a later request already won
          setSelections(parseCourseSelections(value));
          setError(undefined);
          setLoading(false);
        })
        .catch((caughtError: unknown) => {
          if (cancelled || id !== requestId.current) return;
          console.warn("Loading the course selection failed.", caughtError);
          setError("Auswahl konnte nicht geladen werden.");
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

  const save = useCallback(async (kind: CourseKind, selection: CourseSelection) => {
    // Read the stored value first, so saving "labor" never drops the "vorlesung" choice.
    const current = parseCourseSelections(await localData.readAccountSetting("course_selection"));
    const next: CourseSelections = { ...current, [kind]: selection };
    await localData.writeAccountSetting("course_selection", next);
    setSelections(next);
  }, []);

  return { selections, loading, error, save };
}
