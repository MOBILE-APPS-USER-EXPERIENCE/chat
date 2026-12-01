import { useEffect, useMemo, useRef, useState } from "react";

import { projectChat, strictInfoOf } from "../envelope";
import type { ProjectChatResult } from "../envelope";
import { appendPendingRows, toProjectionInput } from "../messaging/strictChat";
import type { PendingEvent } from "../messaging/strictChat";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { ChatRow, OutboxRow, RawMessage } from "../storage/types";
import { keepIfEqual } from "../utils/keep-if-equal";
import { outboxKey } from "../utils/strict-outbox";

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
 *
 * The outbox rows of the chat are appended to the projection input as virtual rows of the sender
 * (`appendPendingRows`), so a pending message, reaction or tag shows up before the server echoes
 * it. `pending` maps the virtual server id of each row to its outbox state.
 */
export function useChatTimeline(
  chatId: number,
  selfUserid: string,
  outbox: readonly OutboxRow[],
): {
  strict: boolean;
  projection: ProjectChatResult | null;
  /** Display time per server id: the server timestamp, else the local receive time. */
  times: Record<number, number>;
  /** Outbox state per virtual server id of the projection input. */
  pending: Record<number, PendingEvent>;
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
      let readStage = "chat";
      void storage.chats
        .get(chatId)
        .then(async (chat) => {
          if (cancelled || id !== requestId.current) return;
          if (chat === null || strictInfoOf(chat) === null) {
            strictChat = false;
            setState({ chat, members: [], rows: [], loading: false, error: false });
            return;
          }
          strictChat = true;
          readStage = "members/messages";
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
        .catch((caughtError: unknown) => {
          // Keeps the previous projection on a read error; the next event or retry tries again.
          if (!cancelled && id === requestId.current) {
            if (__DEV__) {
              console.warn(
                `Loading strict chat ${chatId} failed during ${readStage}.`,
                caughtError,
              );
            }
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

  const strict = state.chat !== null && strictInfoOf(state.chat) !== null;
  const chatName = state.chat?.name ?? "";
  // The upgrade identity: a newly detected upgrade changes the strict start and the header, so
  // the projection must be rebuilt even when the rows did not change.
  const upgradeKey = state.chat?.strictUpgrade?.fromId ?? 0;
  const membersKey = JSON.stringify(state.members);
  const rowCount = state.rows.length;
  const maxRowId = rowCount === 0 ? 0 : state.rows[rowCount - 1].id;
  // Compact identity of the outbox rows: the projection needs to know which events are queued,
  // in which state, and with which text (an edit rewrites the text of an unsent row in place).
  const outboxRowsKey = outboxKey(outbox);

  const projected = useMemo(() => {
    if (!strict || state.chat === null) return null;
    const input = toProjectionInput({
      chat: state.chat,
      members: state.members,
      rows: state.rows,
      selfUserid,
    });
    const appended = appendPendingRows(input.rows, outbox, selfUserid);
    return {
      projection: projectChat({ ...input, rows: appended.rows }),
      pending: appended.pending,
    };
    // The projection only depends on the chat name, the member list, the loaded rows and the
    // outbox rows; the row count plus the highest id identify the row set without hashing every
    // text, and the outbox key identifies the queued events. The upgrade identity is part of the
    // key because a detected upgrade changes the strict start without changing any row. The state
    // fields are read through the closure, so they are intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by name, upgrade, members JSON, row count, max id and outbox key
  }, [strict, chatName, upgradeKey, membersKey, rowCount, maxRowId, outboxRowsKey, selfUserid]);

  const projection = projected?.projection ?? null;

  const pending = useMemo(() => {
    const result: Record<number, PendingEvent> = {};
    for (const event of projected?.pending ?? []) result[event.serverId] = event;
    return result;
  }, [projected]);

  const times = useMemo(() => {
    const result: Record<number, number> = {};
    for (const row of state.rows) result[row.id] = row.sentAt ?? row.receivedAt;
    for (const event of projected?.pending ?? []) result[event.serverId] = event.createdAt;
    return result;
  }, [state.rows, projected]);

  return {
    strict,
    projection,
    times,
    pending,
    loading: state.loading,
    error: state.error,
  };
}
