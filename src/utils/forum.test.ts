/** @jest-environment node */

import { buildChatName, type ProjectChatResult, type TimelineItem } from "../envelope";
import type { ChatRow } from "../storage/types";
import { forumPostComments, isForumChat, selectForums, sortForumPosts } from "./forum";

function chat(id: number, kind: "forum" | "forum-post" | "group", patch: Partial<ChatRow> = {}): ChatRow {
  return {
    id, name: buildChatName({ kind, moderation: false, name: "Forum" }),
    visibility: "public", directchat: false, role: "member", joined: true,
    ownerUserid: "owner", firstSeenAt: 1, missingSince: null, goneAt: null,
    syncedAt: 1, polledUpTo: 0, lastPolledAt: null, ...patch,
  };
}

test("separates active joined and public unjoined forums without merging names", () => {
  const rows = [
    chat(1, "forum"), chat(2, "forum"), chat(3, "forum", { joined: false }),
    chat(4, "forum", { visibility: "private" }), chat(5, "forum", { missingSince: 1 }),
    chat(6, "forum-post"), chat(7, "group"),
  ];
  expect(selectForums(rows).joined.map((row) => row.id)).toEqual([1, 2]);
  expect(selectForums(rows).browse.map((row) => row.id)).toEqual([3]);
  expect(rows.map(isForumChat)).toEqual([true, true, true, true, true, true, false]);
});

test("sorts posts newest first without mutating the projection", () => {
  const posts = [1, 3, 2].map((serverId) => ({
    serverId, eventId: `event-${serverId}`, author: "owner", chat: serverId, title: "Post", preview: "",
  }));
  expect(sortForumPosts(posts).map((post) => post.serverId)).toEqual([3, 2, 1]);
  expect(posts.map((post) => post.serverId)).toEqual([1, 3, 2]);
});

test("sorts best by score, unknown last and newest first on ties", () => {
  const posts = [1, 2, 3, 4, 5].map((serverId) => ({
    serverId, eventId: `event-${serverId}`, author: "owner", chat: serverId, title: "Post", preview: "",
  }));
  expect(sortForumPosts(posts, "best", { 1: -1, 2: 3, 4: 0, 5: 3 }).map((post) => post.chat))
    .toEqual([5, 2, 4, 1, 3]);
  expect(posts.map((post) => post.chat)).toEqual([1, 2, 3, 4, 5]);
});

test("post comments exclude system events and the initial post while keeping unreadable rows", () => {
  const item = (serverId: number, kind: TimelineItem["kind"]): TimelineItem => ({
    serverId, kind, author: "owner", eventId: null, participation: "verified",
  });
  const timeline = [item(1, "system"), item(2, "message"), item(3, "message"), item(4, "unreadable")];
  const projection = { timeline } as ProjectChatResult;
  expect(forumPostComments(projection, 2).map((entry) => entry.serverId)).toEqual([3, 4]);
  expect(forumPostComments(projection, undefined).map((entry) => entry.serverId)).toEqual([2, 3, 4]);
});
