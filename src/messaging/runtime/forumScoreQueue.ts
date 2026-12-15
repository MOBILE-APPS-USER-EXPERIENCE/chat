type ScorePost = { id: number; lastPolledAt: number | null };

export type ForumScoreQueue = {
  feedId: number | null;
  nextId: number | null;
  lastAttemptAt: ReadonlyMap<number, number>;
  lastPostPollAt: number | null;
};

export function emptyForumScoreQueue(): ForumScoreQueue {
  return { feedId: null, nextId: null, lastAttemptAt: new Map(), lastPostPollAt: null };
}

/** Selects at most one due post; attempts remain throttled across feed closures. */
export function nextForumScorePoll(
  state: ForumScoreQueue,
  feedId: number | null,
  posts: readonly ScorePost[],
  now: number,
): { state: ForumScoreQueue; chatId: number | null } {
  if (feedId === null) return { state: { ...state, feedId: null, nextId: null }, chatId: null };
  const queue = state.feedId === feedId ? state : { ...state, feedId, nextId: null };
  if (queue.lastPostPollAt !== null && now - queue.lastPostPollAt < 30_000) {
    return { state: queue, chatId: null };
  }
  const start = Math.max(0, posts.findIndex((post) => post.id === queue.nextId));
  for (let offset = 0; offset < posts.length; offset += 1) {
    const index = (start + offset) % posts.length;
    const post = posts[index];
    const last = Math.max(post.lastPolledAt ?? -Infinity, queue.lastAttemptAt.get(post.id) ?? -Infinity);
    if (now - last < 600_000) continue;
    const lastAttemptAt = new Map(queue.lastAttemptAt);
    lastAttemptAt.set(post.id, now);
    return {
      state: { feedId, nextId: posts[(index + 1) % posts.length].id, lastAttemptAt, lastPostPollAt: now },
      chatId: post.id,
    };
  }
  return { state: queue, chatId: null };
}
