/** @jest-environment node */
import { emptyForumScoreQueue, nextForumScorePoll } from "./forumScoreQueue";

test("round-robins with a 30 second gap and a 10 minute per-post limit", () => {
  const posts = [{ id: 1, lastPolledAt: null }, { id: 2, lastPolledAt: null }];
  let result = nextForumScorePoll(emptyForumScoreQueue(), 9, posts, 0);
  expect(result.chatId).toBe(1);
  result = nextForumScorePoll(result.state, 9, posts, 29_999);
  expect(result.chatId).toBeNull();
  result = nextForumScorePoll(result.state, 9, posts, 30_000);
  expect(result.chatId).toBe(2);
  result = nextForumScorePoll(result.state, 9, posts, 599_999);
  expect(result.chatId).toBeNull();
  result = nextForumScorePoll(result.state, 9, posts, 600_000);
  expect(result.chatId).toBe(1);
});

test("closing drops the queue but keeps throttles and honours previous open-chat polls", () => {
  const posts = [{ id: 1, lastPolledAt: 50 }, { id: 2, lastPolledAt: null }];
  let result = nextForumScorePoll(emptyForumScoreQueue(), 9, posts, 100);
  expect(result.chatId).toBe(2);
  result = nextForumScorePoll(result.state, null, [], 101);
  expect(result.state.feedId).toBeNull();
  expect(result.state.nextId).toBeNull();
  result = nextForumScorePoll(result.state, 9, posts, 30_100);
  expect(result.chatId).toBeNull();
  result = nextForumScorePoll(result.state, 9, posts, 600_050);
  expect(result.chatId).toBe(1);
});
