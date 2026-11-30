import * as React from "react";
import { act, create } from "react-test-renderer";

import { buildChatName } from "../envelope";
import { PROJECTION_VERSION } from "../messaging/projectionService";
import * as runtimeModule from "../messaging/runtime";
import { MemoryAccountStorageFactory } from "../storage/memory";
import type { AccountStorage } from "../storage/ports";
import type { ChatProjectionRow, ChatSnapshot, RawMessageInput } from "../storage/types";
import { useChatPreviews } from "./use-chat-previews";

type RuntimeModule = typeof import("../messaging/runtime");
type RuntimeMock = RuntimeModule & {
  __setStorage: (storage: AccountStorage | null) => void;
};

jest.mock("../messaging/runtime", () => {
  const chatListeners = new Set<() => void>();
  const anyMessageListeners = new Set<() => void>();
  const anyChatDataListeners = new Set<() => void>();
  let storage: import("../storage/ports").AccountStorage | null = null;
  return {
    storageEvents: {
      subscribeChats: (listener: () => void) => {
        chatListeners.add(listener);
        return () => {
          chatListeners.delete(listener);
        };
      },
      emitChats: () => {
        for (const listener of [...chatListeners]) listener();
      },
      subscribeAnyMessages: (listener: () => void) => {
        anyMessageListeners.add(listener);
        return () => {
          anyMessageListeners.delete(listener);
        };
      },
      emitMessages: () => {
        for (const listener of [...anyMessageListeners]) listener();
      },
      subscribeAnyChatData: (listener: () => void) => {
        anyChatDataListeners.add(listener);
        return () => {
          anyChatDataListeners.delete(listener);
        };
      },
      emitChatData: () => {
        for (const listener of [...anyChatDataListeners]) listener();
      },
    },
    syncRuntime: {
      getAccountStorage: () => storage,
    },
    __setStorage: (next: import("../storage/ports").AccountStorage | null) => {
      storage = next;
    },
  };
});

const runtimeMock = runtimeModule as unknown as RuntimeMock;

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

function snapshot(id: number, name: string): ChatSnapshot {
  return {
    id,
    name,
    visibility: "private",
    directchat: false,
    role: "member",
    joined: true,
    ownerUserid: null,
    members: [],
  };
}

function message(id: number, chatId: number, text: string): RawMessageInput {
  return {
    id,
    userid: "user1",
    userNick: null,
    userFullname: null,
    userHash: null,
    serverTime: null,
    sentAt: 1000 + id,
    important: false,
    text,
    photoId: null,
    fileId: null,
    position: null,
  };
}

function stateRow(chatId: number, overrides: Partial<ChatProjectionRow> = {}): ChatProjectionRow {
  return {
    chatId,
    version: PROJECTION_VERSION,
    upToId: 5,
    membersKey: "[]",
    displayName: "Projizierter Name",
    lastVisibleId: 5,
    lastText: "Letzte Nachricht",
    lastAuthor: "user2",
    lastTime: 1234,
    updatedAt: 0,
    ...overrides,
  };
}

function Harness({
  onResult,
}: Readonly<{ onResult: (result: ReturnType<typeof useChatPreviews>) => void }>) {
  const result = useChatPreviews();
  onResult(result);
  return null;
}

describe("useChatPreviews", () => {
  let storage: AccountStorage;

  beforeEach(async () => {
    const factory = new MemoryAccountStorageFactory();
    storage = await factory.open("acc1");
    runtimeMock.__setStorage(storage);
  });

  async function render(): Promise<{
    latest: () => ReturnType<typeof useChatPreviews> | undefined;
    unmount: () => void;
  }> {
    let current: ReturnType<typeof useChatPreviews> | undefined;
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
      renderer = create(
        React.createElement(Harness, {
          onResult: (result) => {
            current = result;
          },
        }),
      );
      await flush();
    });
    return {
      latest: () => current,
      unmount: () => renderer?.unmount(),
    };
  }

  test("reads the strict preview from the stored state row", async () => {
    await storage.chats.applySnapshot(
      [snapshot(1, buildChatName("Strict", { kind: "group", moderation: false }))],
      0,
    );
    await storage.chatProjections.upsert(stateRow(1));
    const view = await render();
    expect(view.latest()?.strictPreviewByChat[1]).toEqual({
      text: "Letzte Nachricht",
      author: "user2",
      time: 1234,
      displayName: "Projizierter Name",
    });
    expect(view.latest()?.loading).toBe(false);
    view.unmount();
  });

  test("falls back to null when the state row is missing", async () => {
    await storage.chats.applySnapshot(
      [snapshot(1, buildChatName("Strict", { kind: "group", moderation: false }))],
      0,
    );
    const view = await render();
    expect(view.latest()?.strictPreviewByChat[1]).toBeNull();
    view.unmount();
  });

  test("falls back to null when the state row has an older version", async () => {
    await storage.chats.applySnapshot(
      [snapshot(1, buildChatName("Strict", { kind: "group", moderation: false }))],
      0,
    );
    await storage.chatProjections.upsert(stateRow(1, { version: PROJECTION_VERSION - 1 }));
    const view = await render();
    expect(view.latest()?.strictPreviewByChat[1]).toBeNull();
    view.unmount();
  });

  test("falls back to null when the state row has no visible message", async () => {
    await storage.chats.applySnapshot(
      [snapshot(1, buildChatName("Strict", { kind: "group", moderation: false }))],
      0,
    );
    await storage.chatProjections.upsert(
      stateRow(1, { lastVisibleId: null, lastText: null, lastAuthor: null, lastTime: null }),
    );
    const view = await render();
    expect(view.latest()?.strictPreviewByChat[1]).toBeNull();
    view.unmount();
  });

  test("keeps the raw latest row of a foreign chat and no strict preview", async () => {
    await storage.chats.applySnapshot([snapshot(2, "Foreign")], 0);
    await storage.messages.appendBatch(2, [message(3, 2, "Hallo")], 0);
    const view = await render();
    expect(view.latest()?.latestByChat[2]?.text).toBe("Hallo");
    expect(view.latest()?.strictPreviewByChat[2]).toBeUndefined();
    view.unmount();
  });

  test("re-reads the state row when a rebuild emits chat data", async () => {
    await storage.chats.applySnapshot(
      [snapshot(1, buildChatName("Strict", { kind: "group", moderation: false }))],
      0,
    );
    const view = await render();
    expect(view.latest()?.strictPreviewByChat[1]).toBeNull();

    await storage.chatProjections.upsert(stateRow(1));
    await act(async () => {
      runtimeModule.storageEvents.emitChatData(1);
      await flush();
    });
    expect(view.latest()?.strictPreviewByChat[1]?.text).toBe("Letzte Nachricht");
    view.unmount();
  });
});
