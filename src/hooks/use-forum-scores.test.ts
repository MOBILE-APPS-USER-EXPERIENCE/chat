import * as React from "react";
import { act, create } from "react-test-renderer";

import { buildChatName, encodeEvent, type ForumPost } from "../envelope";
import { msg } from "../messaging/__tests__/fakes";
import { storageEvents, syncRuntime } from "../messaging/runtime";
import { MemoryAccountStorageFactory } from "../storage/memory";
import { useForumScores } from "./use-forum-scores";

jest.mock("../messaging/runtime", () => {
  const { StorageEvents } = jest.requireActual("../messaging/runtime/storageEvents");
  return { storageEvents: new StorageEvents(), syncRuntime: { getAccountStorage: jest.fn() } };
});

const post: ForumPost = {
  chat: 2, serverId: 1, eventId: "forum-post-1", author: "owner", title: "Titel", preview: "",
};

async function flush() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

test("feed score tracks queued votes and their removal", async () => {
  const storage = await new MemoryAccountStorageFactory().open("account");
  jest.spyOn(syncRuntime, "getAccountStorage").mockReturnValue(storage);
  await storage.chats.applySnapshot([{
    id: 2, name: buildChatName({ kind: "forum-post", moderation: false, name: "Titel" }),
    visibility: "public", directchat: false, role: "member", joined: true, ownerUserid: "owner",
    members: [{ userid: "owner", role: "owner" }, { userid: "reader", role: "member" }],
  }], 1);
  await storage.messages.appendBatch(2, [{
    ...msg(1, encodeEvent({ id: "post-body-1", type: "message", payload: { text: "Text" } })),
    userid: "owner",
  }], 2);

  let latest: ReturnType<typeof useForumScores> | undefined;
  function Harness() {
    latest = useForumScores([post], "reader");
    return null;
  }
  let renderer: ReturnType<typeof create> | undefined;
  await act(async () => { renderer = create(React.createElement(Harness)); await flush(); });
  expect(latest?.scores[2]).toBe(0);

  await act(async () => {
    await storage.outbox.enqueue({
      chatId: 2,
      text: encodeEvent({ id: "vote-event-1", type: "vote", payload: { target: "post-body-1", active: true, value: 1 } }),
      important: false, photoUri: null, fileUri: null, position: null,
    }, "vote-event-1", 3);
    storageEvents.emitOutbox(2);
    await flush();
  });
  expect(latest?.scores[2]).toBe(1);

  await act(async () => {
    await storage.outbox.discard("vote-event-1");
    storageEvents.emitOutbox(2);
    await flush();
  });
  expect(latest?.scores[2]).toBe(0);
  await act(async () => { renderer?.unmount(); });
});
