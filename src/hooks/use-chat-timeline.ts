import { useEffect, useMemo, useRef, useState } from "react";

import { chatHeaderOf, projectChat } from "../envelope";
import type { ProjectChatResult } from "../envelope";
import { toProjectionInput } from "../messaging/strictChat";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { ChatRow, RawMessage } from "../storage/types";
import { keepIfEqual } from "../utils/keep-if-equal";

const STORAGE_RETRY_MS = 200;

interface TimelineState {
  chat: ChatRow | null;
  members: { userid: string; role: "owner" | "member" | "invited" }[];
  rows: RawMessage[];
  loading: boolean;
  error: boolean;
}

const EMPTY_STATE: TimelineState = {
  chat: null,
  members: [],
  rows: [],
  loading: true,
  error: false,
};

/**
 * Read-only projection of a strict chat (ADR-007). Foreign chats never load rows here: they keep
 * the paged message path. A strict chat loads its whole log, because the projection needs every
 * event in order; that is acceptable for the current chat sizes and documented in
 * docs/ai-use/local-storage-and-messaging.md.
 */
export function useChatTimeline(
  chatId: number,
  selfUserid: string,
): {
  strict: boolean;
  projection: ProjectChatResult | null;
  /** Display time per server id: the server timestamp, else the local receive time. */
  times: Record<number, number>;
  loading: boolean;
  error: boolean;
} {
  const [state, setState] = useState<TimelineState>(EMPTY_STATE);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // Foreign chats keep the paged message path, so message events must not trigger a reload here.
    let strictChat = false;

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setState(EMPTY_STATE);
          // Storage opens asynchronously right after sign-in; retry briefly until it is ready.
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void storage.chats
        .get(chatId)
        .then(async (chat) => {
          if (cancelled || id !== requestId.current) return;
          if (chat === null || chatHeaderOf(chat) === null) {
            strictChat = false;
            setState({ chat, members: [], rows: [], loading: false, error: false });
            return;
          }
          strictChat = true;
          const [members, rows] = await Promise.all([
            storage.chats.listMembers(chatId),
            storage.messages.listAll(chatId),
          ]);
          if (cancelled || id !== requestId.current) return;
          setState((previous) => ({
            chat,
            members: keepIfEqual(previous.members, members),
            rows: keepIfEqual(previous.rows, rows),
            loading: false,
            error: false,
          }));
        })
        .catch(() => {
          // Keeps the previous projection on a read error; the next event or retry tries again.
          if (!cancelled && id === requestId.current) {
            setState((previous) => ({ ...previous, loading: false, error: true }));
          }
        });
    };

    load();
    const unsubscribeChats = storageEvents.subscribeChats(load);
    const unsubscribeMessages = storageEvents.subscribeMessages(chatId, () => {
      if (strictChat) load();
    });
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeChats();
      unsubscribeMessages();
    };
  }, [chatId]);

  const strict = state.chat !== null && chatHeaderOf(state.chat) !== null;
  const chatName = state.chat?.name ?? "";
  const membersKey = JSON.stringify(state.members);
  const rowCount = state.rows.length;
  const maxRowId = rowCount === 0 ? 0 : state.rows[rowCount - 1].id;

  const projection = useMemo(() => {
    if (!strict || state.chat === null) return null;
    return projectChat(
      toProjectionInput({
        chat: state.chat,
        members: state.members,
        rows: state.rows,
        selfUserid,
      }),
    );
    // The projection only depends on the chat name, the member list and the loaded rows; the
    // row count plus the highest id identify the row set without hashing every text. The state
    // fields are read through the closure, so they are intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by name, members JSON, row count and max id
  }, [strict, chatName, membersKey, rowCount, maxRowId, selfUserid]);

  const times = useMemo(() => {
    const result: Record<number, number> = {};
    for (const row of state.rows) result[row.id] = row.sentAt ?? row.receivedAt;
    return result;
  }, [state.rows]);

  return {
    strict,
    projection,
    times,
    loading: state.loading,
    error: state.error,
  };
}
