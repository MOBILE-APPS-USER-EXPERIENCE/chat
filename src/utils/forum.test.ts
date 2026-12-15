/** @jest-environment node */

import { buildChatName } from "../envelope";
import type { ChatRow } from "../storage/types";
import { isForumChat, selectForums } from "./forum";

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
