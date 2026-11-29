/** @jest-environment node */

import { searchMessages } from "./searchMessages";
import type { ChatRow, MessageTagRow, RawMessage } from "./types";

const chat: ChatRow = {
  id: 1,
  name: "Chat 1",
  visibility: "private",
  directchat: false,
  role: "member",
  joined: true,
  ownerUserid: null,
  firstSeenAt: 100,
  missingSince: null,
  goneAt: null,
  syncedAt: 100,
  polledUpTo: 0,
  lastPolledAt: null,
};

const message = (id: number, text: string | null): RawMessage => ({
  chatId: 1,
  id,
  userid: "user1",
  userNick: "Alex",
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: id,
  receivedAt: id,
  important: false,
  text,
  photoId: null,
  fileId: null,
  position: null,
});

const messages = [message(1, "He said &#34;hi&#34;"), message(2, "it&#39;s"), message(3, "Hallo")];

const repository = {
  listPage: async (_chatId: number, options: { beforeId?: number; limit: number }) => {
    const start = options.beforeId === undefined
      ? messages.length
      : messages.findIndex((row) => row.id === options.beforeId);
    return messages.slice(Math.max(0, start - options.limit), start);
  },
};

const noTags: MessageTagRow[] = [];

describe("searchMessages", () => {
  it("finds a message by its decoded text", async () => {
    const hits = await searchMessages(repository, [chat], noTags, '"hi"');
    expect(hits.map((hit) => hit.message.id)).toEqual([1]);
  });

  it("finds a message by a decoded apostrophe", async () => {
    const hits = await searchMessages(repository, [chat], noTags, "it's");
    expect(hits.map((hit) => hit.message.id)).toEqual([2]);
  });

  it("does not match the raw entity", async () => {
    const hits = await searchMessages(repository, [chat], noTags, "&#34;");
    expect(hits).toEqual([]);
  });
});
