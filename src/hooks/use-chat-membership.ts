import { useCallback, useRef, useState } from "react";

import { PendingOutboxError } from "../messaging/errors";
import { localData, syncRuntime } from "../messaging/runtime";
import type { ChatRow } from "../storage/types";
import { describeChatActionError } from "../utils/chat-actions";
import { showNotice } from "./use-notice";
import { useSyncStatus } from "./use-sync-status";

export type MembershipAction = "leave" | "delete";
export type MembershipRequest = { chat: ChatRow; name: string; action: MembershipAction };

/**
 * Leave and delete for the chat list (swipe and ⋯) and the "Chat-Infos" page, so all of them use
 * the same flow: `ask` opens the confirmation, `confirm` runs the action.
 * - Leave: the existing `syncRuntime.leaveChat` (server; strict chats post `left` first).
 * - Delete: hides the chat on this device only (chat setting `hidden`, ADR-006 class C).
 *   No server call, the other members are not affected. Works offline.
 * `onDone` runs after success, e.g. to go back to the chat list.
 */
export function useChatMembership(onDone?: (action: MembershipAction) => void) {
  const offline = useSyncStatus().status === "offline";
  const [request, setRequest] = useState<MembershipRequest | null>(null);
  const [failed, setFailed] = useState<MembershipRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // A ref, not state: blocks a second tap before React has re-rendered with `busy`.
  const running = useRef(false);

  const ask = useCallback((next: MembershipRequest) => setRequest(next), []);
  const cancel = useCallback(() => setRequest(null), []);

  const run = useCallback(async (next: MembershipRequest) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    setFailed(null);
    try {
      if (next.action === "leave") await syncRuntime.leaveChat(next.chat.id);
      else await localData.hideChat(next.chat.id);
      showNotice(next.action === "leave" ? "Chat verlassen" : "Chat gelöscht");
      onDone?.(next.action);
    } catch (caughtError) {
      setFailed(next);
      // Same text as the "Verlassen" button in the chat screen (strict chats, ADR-007).
      setError(next.action === "delete"
        ? "Der Chat konnte nicht gelöscht werden."
        : caughtError instanceof PendingOutboxError
          ? "Es warten noch Nachrichten oder Änderungen. Bitte erst senden oder verwerfen."
          : describeChatActionError(caughtError, "leave"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [onDone]);

  const confirm = useCallback(() => {
    if (request === null) return;
    setRequest(null);
    void run(request);
  }, [request, run]);

  const retry = useCallback(() => {
    if (failed !== null) void run(failed);
  }, [failed, run]);

  const dismissError = useCallback(() => {
    setFailed(null);
    setError(undefined);
  }, []);

  return { offline, request, busy, error, ask, cancel, confirm, retry, dismissError };
}

export type ChatMembership = ReturnType<typeof useChatMembership>;
