import { useSyncExternalStore } from "react";

/*
 * One short app-wide notice ("Chat verlassen"), shown for a few seconds. It lives outside React
 * so it survives the navigation back to the chat list. useSyncExternalStore re-renders the
 * component that shows it whenever the notice changes.
 */

const NOTICE_MS = 3000;

let current: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Shows `text` for three seconds and replaces any notice still visible. */
export function showNotice(text: string): void {
  current = text;
  clearTimeout(timer);
  timer = setTimeout(() => {
    current = null;
    emit();
  }, NOTICE_MS);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The visible notice, or null. */
export function useNotice(): string | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
