import { useMemo } from "react";

import { sortForumPosts } from "../utils/forum";
import { useChatTimeline } from "./use-chat-timeline";
import { useOutbox } from "./use-outbox";

export function useForumFeed(chatId: number, selfUserid: string) {
  const outbox = useOutbox(chatId);
  const timeline = useChatTimeline(chatId, selfUserid, outbox.pending);
  const posts = useMemo(
    () => sortForumPosts(timeline.projection?.forumPosts ?? []),
    [timeline.projection],
  );
  return { ...timeline, posts };
}
