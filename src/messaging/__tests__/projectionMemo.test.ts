/** @jest-environment node */

import { buildChatName, encodeEvent } from "../../envelope";
import type { ChatRow, RawMessage } from "../../storage/types";
import { ProjectionMemo, projectChatMemoized } from "../projectionMemo";
import { toProjectionInput } from "../strictChat";

const owner = "abcdit01";
const member = "efghit02";

const chat: ChatRow = {
  id: 7,
  name: buildChatName({ kind: "group", moderation: false, name: "Memo Chat" }),
  visibility: "private",
  directchat: false,
  role: "owner",
  joined: true,
  ownerUserid: owner,
  firstSeenAt: 1,
  missingSince: null,
  goneAt: null,
  syncedAt: 1,
  polledUpTo: 0,
  lastPolledAt: null,
};

const members = [
  { userid: owner, role: "owner" as const },
  { userid: member, role: "member" as const },
];

const row = (id: number, text: string): RawMessage => ({
  chatId: 7,
  id,
  userid: member,
  userNick: null,
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: 1000 + id,
  receivedAt: 2000 + id,
  important: false,
  text: encodeEvent({
    id: `evt-${String(id).padStart(8, "0")}`,
    type: "message",
    payload: { text },
  }),
  photoId: null,
  fileId: null,
  position: null,
});

function project(memo: ProjectionMemo, rows: RawMessage[], selfUserid: string | null = owner) {
  return memo.project(
    toProjectionInput({ chat, members, rows, selfUserid }),
    {
      chatId: chat.id,
      chatName: chat.name,
      maxRowId: rows.reduce((max, entry) => (Math.max(entry.id, max)), 0),
      membersKey: JSON.stringify(members),
      selfUserid,
    },
  );
}

describe("ProjectionMemo", () => {
  test("returns the cached projection for an identical input", () => {
    const memo = new ProjectionMemo();
    const rows = [row(1, "Hallo")];
    const first = project(memo, rows);
    const second = project(memo, rows);
    expect(second).toBe(first);
    expect(memo.size).toBe(1);
  });

  test("re-projects when the newest row changed", () => {
    const memo = new ProjectionMemo();
    const first = project(memo, [row(1, "Hallo")]);
    const second = project(memo, [row(1, "Hallo"), row(2, "Neu")]);
    expect(second).not.toBe(first);
    expect(second.timeline.map((item) => item.text)).toEqual(["Hallo", "Neu"]);
    expect(memo.size).toBe(2);
  });

  test("keeps two accounts apart", () => {
    const memo = new ProjectionMemo();
    const rows = [row(1, "Hallo")];
    const first = project(memo, rows, owner);
    const second = project(memo, rows, member);
    expect(second).not.toBe(first);
    expect(memo.size).toBe(2);
  });

  test("re-projects when the chat name changed", () => {
    const memo = new ProjectionMemo();
    const rows = [row(1, "Hallo")];
    const renamed: ChatRow = {
      ...chat,
      name: buildChatName({ kind: "group", moderation: false, name: "Anderer Name" }),
    };
    const first = memo.project(toProjectionInput({ chat, members, rows, selfUserid: owner }), {
      chatId: chat.id,
      chatName: chat.name,
      maxRowId: 1,
      membersKey: JSON.stringify(members),
      selfUserid: owner,
    });
    const second = memo.project(
      toProjectionInput({ chat: renamed, members, rows, selfUserid: owner }),
      {
        chatId: renamed.id,
        chatName: renamed.name,
        maxRowId: 1,
        membersKey: JSON.stringify(members),
        selfUserid: owner,
      },
    );
    expect(second).not.toBe(first);
    expect(second.displayName).toBe("Anderer Name");
  });

  test("evicts the least recently used entry above the capacity", () => {
    const memo = new ProjectionMemo(2);
    const rows = [row(1, "Hallo")];
    const first = project(memo, rows);
    project(memo, [row(1, "Hallo"), row(2, "Zwei")]);
    project(memo, [row(1, "Hallo"), row(2, "Zwei"), row(3, "Drei")]);
    expect(memo.size).toBe(2);
    // The first entry was evicted, so it is projected again instead of being returned.
    expect(project(memo, rows)).not.toBe(first);
  });

  test("clear drops every entry", () => {
    const memo = new ProjectionMemo();
    project(memo, [row(1, "Hallo")]);
    memo.clear();
    expect(memo.size).toBe(0);
  });
});

describe("projectChatMemoized", () => {
  test("invalidates a forum projection when referenced chat metadata changes", () => {
    const memo = new ProjectionMemo();
    const forum = { ...chat, name: buildChatName({ kind: "forum", moderation: false, name: "Forum" }) };
    const rows = [{
      ...row(1, ""),
      text: encodeEvent({ id: "event-post-1", type: "forum.post", payload: { chat: 42, title: "Post", preview: "" } }),
    }];
    const base = toProjectionInput({ chat: forum, members, rows, selfUserid: owner });
    const args = { chat: forum, members, rows, selfUserid: owner, memo };
    const unknown = projectChatMemoized({ ...args, input: { ...base, postChats: new Map() } });
    const known = projectChatMemoized({
      ...args,
      input: { ...base, postChats: new Map([[42, { ownerUserid: member, kind: "forum-post", gone: false }]]) },
    });
    expect(unknown.forumPosts).toHaveLength(0);
    expect(known.forumPosts).toHaveLength(1);
    expect(known).not.toBe(unknown);
  });

  test("derives the key from the chat, the members and the rows", () => {
    const rows = [row(1, "Hallo")];
    const args = {
      chat,
      members,
      rows,
      selfUserid: owner,
      input: toProjectionInput({ chat, members, rows, selfUserid: owner }),
    };
    const first = projectChatMemoized(args);
    const second = projectChatMemoized(args);
    expect(second).toBe(first);
  });
});
