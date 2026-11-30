import { msg, snap } from "../../messaging/__tests__/fakes";
import { MemoryAccountStorageFactory } from "../memory";
import { searchMessages } from "../searchMessages";
import type { ChatRow, MessageTagRow, RawMessage } from "../types";

const tag = (chatId: number, target: string, tagKey: string, display = tagKey): MessageTagRow => ({
  chatId,
  target,
  tagKey,
  display,
  origin: "local",
  updatedAt: 100,
});

test("finds text and tags across storage pages without duplicates or results from other chats", async () => {
  const storage = await new MemoryAccountStorageFactory().open("account");
  await storage.chats.applySnapshot([snap(1), snap(2), snap(3)], 0);
  await storage.messages.appendBatch(1, [
    { ...msg(1), text: "Die Nächste\n   Prüfung", sentAt: null },
    { ...msg(2), text: null, sentAt: null },
    { ...msg(3), text: "Nächste Prüfung", sentAt: null },
    ...Array.from({ length: 103 }, (_, index) => ({ ...msg(index + 4), text: "Weiterer Verlauf" })),
  ], 10);
  await storage.messages.appendBatch(2, [{ ...msg(1), text: "Nächste Prüfung", sentAt: null }], 20);
  await storage.messages.appendBatch(3, [{ ...msg(1), text: "Nächste Prüfung" }], 30);
  const scope = (await storage.chats.list()).filter(({ id }) => id !== 3);
  const tags = [
    tag(1, "m2", "nächste prüfung", "Nächste Prüfung"),
    tag(1, "m3", "nächste prüfung", "Nächste Prüfung"),
  ];

  const hits = await searchMessages(storage.messages, scope, tags, "  NA\u0308CHSTE PRÜF ");
  expect(hits.map(({ chat, message, body }) => [chat.id, message.id, body])).toEqual([
    [2, 1, "Nächste Prüfung"],
    [1, 3, "Nächste Prüfung"],
    [1, 2, ""],
    [1, 1, "Die Nächste\n   Prüfung"],
  ]);
  await expect(searchMessages(storage.messages, [scope[0]], tags, " ")).resolves.toEqual([]);
});

test("returns the display names of the matching tags and ignores event-id targets", async () => {
  const storage = await new MemoryAccountStorageFactory().open("account");
  await storage.chats.applySnapshot([snap(1)], 0);
  await storage.messages.appendBatch(1, [
    { ...msg(1), text: "Ohne Text", sentAt: null },
    { ...msg(2), text: "Ohne Text", sentAt: null },
  ], 10);
  const tags = [
    tag(1, "m1", "projekt a", "Projekt A"),
    tag(1, "m1", "wichtig", "Wichtig"),
    tag(1, "3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071", "projekt a", "Projekt A"),
  ];

  const hits = await searchMessages(storage.messages, await storage.chats.list(), tags, "projekt");
  expect(hits.map(({ message, tags: hitTags, body }) => [message.id, hitTags, body])).toEqual([
    [1, ["Projekt A", "Wichtig"], "Ohne Text"],
  ]);
});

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
  strictUpgrade: null,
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
    expect(hits.map((hit) => [hit.message.id, hit.body])).toEqual([[1, 'He said "hi"']]);
  });

  it("finds a message by a decoded apostrophe", async () => {
    const hits = await searchMessages(repository, [chat], noTags, "it's");
    expect(hits.map((hit) => [hit.message.id, hit.body])).toEqual([[2, "it's"]]);
  });

  it("does not match the raw entity", async () => {
    const hits = await searchMessages(repository, [chat], noTags, "&#34;");
    expect(hits).toEqual([]);
  });
});
