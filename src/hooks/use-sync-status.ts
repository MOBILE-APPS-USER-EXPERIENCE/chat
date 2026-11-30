import { useSyncExternalStore } from "react";

import { syncRuntime } from "@/messaging/runtime";
import type { SyncRuntimeStatus } from "@/messaging/runtime";

const SERVER_SNAPSHOT: SyncRuntimeStatus = {
  status: "none",
  lastAttemptAt: null,
};

const subscribe = (listener: () => void): (() => void) =>
  syncRuntime.subscribeStatus(listener);
const getSnapshot = (): SyncRuntimeStatus => syncRuntime.getStatus();
const getServerSnapshot = (): SyncRuntimeStatus => SERVER_SNAPSHOT;

export function useSyncStatus(): SyncRuntimeStatus {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
