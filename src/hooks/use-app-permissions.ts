import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { localData, storageEvents, syncRuntime } from "../messaging/runtime";
import {
  parseStoredPermissions,
  permissionDecision,
  withChoice,
  type PermissionArea,
  type PermissionChoice,
  type StoredPermissions,
} from "../utils/app-permissions";

const STORAGE_RETRY_MS = 200;

/*
 * "Während der Nutzung der App": kept only in memory, so it is gone after the app restarts
 * (on the web: after a reload). Components subscribe to it with useSyncExternalStore.
 */
let sessionGrants: ReadonlySet<PermissionArea> = new Set();
const sessionListeners = new Set<() => void>();

function setSessionGrant(area: PermissionArea, granted: boolean): void {
  const next = new Set(sessionGrants);
  if (granted) next.add(area);
  else next.delete(area);
  sessionGrants = next;
  for (const listener of sessionListeners) listener();
}

function subscribeSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function readStored(): Promise<StoredPermissions> {
  return localData.readAccountSetting("permissions").then(parseStoredPermissions);
}

/** Stores a choice; "Während der Nutzung" goes to memory, "Nur einmal" stores nothing. */
async function applyChoice(area: PermissionArea, choice: PermissionChoice): Promise<void> {
  setSessionGrant(area, choice === "session");
  await localData.writeAccountSetting("permissions", withChoice(await readStored(), area, choice));
}

/** The stored permissions and the session grants, for "Profil → Berechtigungen". */
export function useAppPermissions(): {
  stored: StoredPermissions;
  sessionGrants: ReadonlySet<PermissionArea>;
  loading: boolean;
  error: string | undefined;
  setChoice: (area: PermissionArea, choice: PermissionChoice) => Promise<void>;
} {
  const [stored, setStored] = useState<StoredPermissions>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestId = useRef(0);
  const grants = useSyncExternalStore(subscribeSession, () => sessionGrants);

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
      void readStored()
        .then((value) => {
          if (cancelled || id !== requestId.current) return; // a later request already won
          setStored(value);
          setError(undefined);
          setLoading(false);
        })
        .catch((caughtError: unknown) => {
          if (cancelled || id !== requestId.current) return;
          console.warn("Loading the permissions failed.", caughtError);
          setError("Berechtigungen konnten nicht geladen werden.");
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

  const setChoice = useCallback(async (area: PermissionArea, choice: PermissionChoice) => {
    await applyChoice(area, choice);
    setStored(await readStored());
  }, []);

  return { stored, sessionGrants: grants, loading, error, setChoice };
}

export type PermissionResult = "allowed" | "denied" | "cancelled";

/**
 * Asks before an action: `await gate.request("location")` answers at once when a choice is
 * stored, otherwise it opens the permission dialog (render `<PermissionDialog {...gate.dialog} />`)
 * and answers with the user's choice. "Nur einmal" allows just this one action.
 */
export function usePermissionGate(): {
  request: (area: PermissionArea) => Promise<PermissionResult>;
  dialog: {
    area: PermissionArea | null;
    onChoose: (choice: PermissionChoice) => void;
    onCancel: () => void;
  };
} {
  const [area, setArea] = useState<PermissionArea | null>(null);
  const pending = useRef<{ area: PermissionArea; resolve: (result: PermissionResult) => void } | null>(null);

  // A screen that closes while the dialog is open must not leave the action waiting forever.
  useEffect(() => () => pending.current?.resolve("cancelled"), []);

  const request = useCallback(async (next: PermissionArea): Promise<PermissionResult> => {
    let stored: StoredPermissions = {};
    try {
      stored = await readStored();
    } catch (caughtError) {
      // Without the stored value the dialog asks again; nothing is allowed silently.
      console.warn("Reading the permissions failed.", caughtError);
    }
    const decision = permissionDecision(next, stored, sessionGrants);
    if (decision !== "ask") return decision;
    pending.current?.resolve("cancelled");
    return new Promise<PermissionResult>((resolve) => {
      pending.current = { area: next, resolve };
      setArea(next);
    });
  }, []);

  const finish = useCallback((result: PermissionResult, choice?: PermissionChoice) => {
    const current = pending.current;
    pending.current = null;
    setArea(null);
    if (current === null) return;
    if (choice !== undefined && choice !== "once") {
      applyChoice(current.area, choice).catch((caughtError: unknown) => {
        // The action itself still follows the choice; only remembering it failed.
        console.warn("Saving a permission failed.", caughtError);
      });
    }
    current.resolve(result);
  }, []);

  return {
    request,
    dialog: {
      area,
      onChoose: (choice) => finish(choice === "denied" ? "denied" : "allowed", choice),
      onCancel: () => finish("cancelled"),
    },
  };
}
