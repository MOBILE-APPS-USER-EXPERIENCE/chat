import { useEffect, useRef, useState } from "react";

import { projectChat, type ForumPost } from "../envelope";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import { appendPendingRows, toProjectionInput } from "../messaging/strictChat";
import { forumPostBody } from "../utils/forum";
import { keepIfEqual } from "../utils/keep-if-equal";

export function useForumScores(posts: readonly ForumPost[], selfUserid: string) {
  const [scores, setScores] = useState<Record<number, number>>({});
  const [error, setError] = useState(false);
  const requestId = useRef(0);
  const idsKey = JSON.stringify(posts.map((post) => post.chat));

  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const ids: number[] = JSON.parse(idsKey);
    const load = () => {
      const storage = syncRuntime.getAccountStorage();
      if (storage === null) {
        retry = setTimeout(load, 200);
        return;
      }
      const request = ++requestId.current;
      void Promise.all(ids.map(async (id) => {
        const chat = await storage.chats.get(id);
        if (chat === null || chat.lastPolledAt === null) return null;
        const [members, rows, outbox] = await Promise.all([
          storage.chats.listMembers(id), storage.messages.listAll(id), storage.outbox.listByChat(id),
        ]);
        const input = toProjectionInput({ chat, members, rows, selfUserid });
        const projection = projectChat({
          ...input, rows: appendPendingRows(input.rows, outbox, selfUserid).rows,
        });
        const body = forumPostBody(projection, chat.ownerUserid);
        return [id, body?.eventId ? projection.forumVotes?.[body.eventId]?.score ?? 0 : 0] as const;
      })).then((entries) => {
        if (cancelled || request !== requestId.current) return;
        setScores((previous) => keepIfEqual(previous, Object.fromEntries(
          entries.filter((entry) => entry !== null),
        )));
        setError(false);
      }).catch((caught: unknown) => {
        if (cancelled || request !== requestId.current) return;
        console.warn("Loading forum scores failed.", caught);
        setError(true);
      });
    };
    load();
    const unsubscribeMessages = storageEvents.subscribeAnyMessages(load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    const unsubscribeOutbox = ids.map((id) => storageEvents.subscribeOutbox(id, load));
    return () => {
      cancelled = true;
      if (retry !== null) clearTimeout(retry);
      unsubscribeMessages();
      unsubscribeChats();
      unsubscribeOutbox.forEach((unsubscribe) => unsubscribe());
    };
  }, [idsKey, selfUserid]);

  return { scores, error };
}
