import { useEffect, useMemo, useRef, useState } from "react";

import type { ProjectChatResult } from "../envelope";
import { projectChat } from "../envelope";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import type { PendingEvent } from "../messaging/strictChat";
import { appendPendingRows, postChatsOf, toProjectionInput } from "../messaging/strictChat";
import type { ChatRow, OutboxRow, RawMessage } from "../storage/types";
import { keepIfEqual } from "../utils/keep-if-equal";
import { chatKind } from "../utils/chat-header";
import { outboxKey } from "../utils/strict-outbox";

const STORAGE_RETRY_MS = 200;

interface TimelineState {
  chat: ChatRow | null;
  members: { userid: string; role: "owner" | "member" | "invited" }[];
  rows: RawMessage[];
  chats: ChatRow[];
  loading: boolean;
  error: boolean;
}

const EMPTY_STATE: TimelineState = {
  chat: null,
  members: [],
  rows: [],
  chats: [],
  loading: true,
  error: false,
};

/**
 * Read-only projection of a chat (ADR-007, ADR-011). The whole log is loaded, because the
 * projection needs every event in order; that is acceptable for the current chat sizes.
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
  projection: ProjectChatResult | null;
  members: TimelineState["members"];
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

    const load = (): void => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        if (!cancelled) {
          setState(EMPTY_STATE);
          retryTimer = setTimeout(load, STORAGE_RETRY_MS);
        }
        return;
      }
      const id = ++requestId.current;
      void storage.chats
        .get(chatId)
        .then(async (chat) => {
          if (cancelled || id !== requestId.current) return;
          if (chat === null) {
            setState({ chat: null, members: [], rows: [], chats: [], loading: false, error: false });
            return;
          }
          const [members, rows, chats] = await Promise.all([
            storage.chats.listMembers(chatId),
            storage.messages.listAll(chatId),
            chatKind(chat) === "forum" ? storage.chats.list() : Promise.resolve([]),
          ]);
          if (cancelled || id !== requestId.current) return;
          setState((previous) => ({
            chat,
            members: keepIfEqual(previous.members, members),
            rows: keepIfEqual(previous.rows, rows),
            chats: keepIfEqual(previous.chats, chats),
            loading: false,
            error: false,
          }));
        })
        .catch((caughtError: unknown) => {
          // Keeps the previous projection on a read error; the next event or retry tries again.
          if (!cancelled && id === requestId.current) {
            if (__DEV__) console.warn(`Loading chat ${chatId} failed.`, caughtError);
            setState((previous) => ({ ...previous, loading: false, error: true }));
          }
        });
    };

    load();
    const unsubscribeChats = storageEvents.subscribeChats(load);
    const unsubscribeMessages = storageEvents.subscribeMessages(chatId, load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      unsubscribeChats();
      unsubscribeMessages();
    };
  }, [chatId]);

  const chatName = state.chat?.name ?? "";
  const membersKey = JSON.stringify(state.members);
  const outboxRowsKey = outboxKey(outbox);

  const projected = useMemo(() => {
    if (state.chat === null) return null;
    const input = toProjectionInput({
      chat: state.chat,
      members: state.members,
      rows: state.rows,
      selfUserid,
      postChats: postChatsOf(state.chats),
    });
    const appended = appendPendingRows(input.rows, outbox, selfUserid);
    return {
      projection: projectChat({ ...input, rows: appended.rows }),
      pending: appended.pending,
    };
    // Keyed by name, members JSON, stored rows and outbox key; the other state fields are read
    // through the closure, so they are intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [chatName, membersKey, state.rows, state.chats, outboxRowsKey, selfUserid]);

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

  return { projection, members: state.members, times, pending, loading: state.loading, error: state.error };
}
