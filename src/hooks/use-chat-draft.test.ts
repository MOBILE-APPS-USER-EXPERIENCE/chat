import * as React from "react";
import { act, create } from "react-test-renderer";

import { MemoryAccountStorageFactory } from "../storage/memory";
import type { AccountStorage } from "../storage/ports";
import type { ChatSettingKey } from "../storage/settingsRegistry";
import * as runtimeModule from "../messaging/runtime";
import { useChatDraft } from "./use-chat-draft";

type RuntimeModule = typeof import("../messaging/runtime");
type RuntimeMock = RuntimeModule & {
  __setStorage: (storage: AccountStorage | null) => void;
};

jest.mock("../messaging/runtime", () => {
  let storage: import("../storage/ports").AccountStorage | null = null;
  return {
    localData: {
      readChatSetting: async (chatId: number, key: ChatSettingKey) => {
        const row = await storage?.chatSettings.get(chatId, key);
        return row === undefined || row === null ? null : JSON.parse(row.value);
      },
      writeChatSetting: async (
        chatId: number,
        key: ChatSettingKey,
        value: unknown,
      ) => {
        if (storage === null) throw new Error("No account storage available");
        await storage.chatSettings.set(chatId, key, JSON.stringify(value), 5000);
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

function Harness({
  onResult,
}: Readonly<{ onResult: (result: ReturnType<typeof useChatDraft>) => void }>) {
  const result = useChatDraft(1);
  onResult(result);
  return null;
}

describe("useChatDraft", () => {
  let storage: AccountStorage;

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc1");
    await storage.chats.applySnapshot(
      [
        {
          id: 1,
          name: "Chat 1",
          visibility: "private",
          directchat: false,
          role: "member",
          joined: true,
          ownerUserid: null,
          members: [],
        },
      ],
      0,
    );
    runtimeMock.__setStorage(storage);
  });

  test("restores the saved draft and persists every composer update", async () => {
    await storage.chatSettings.set(1, "draft", JSON.stringify("saved"), 100);
    let latest: ReturnType<typeof useChatDraft> | undefined;
    let renderer: ReturnType<typeof create> | undefined;

    await act(async () => {
      renderer = create(
        React.createElement(Harness, {
          onResult: (result) => {
            latest = result;
          },
        }),
      );
      await flush();
    });

    expect(latest?.draft).toBe("saved");
    expect(latest?.loading).toBe(false);

    await act(async () => {
      latest?.saveDraft("first keystroke");
      latest?.saveDraft("unsent message");
      await flush();
    });
    expect(await storage.chatSettings.get(1, "draft")).toEqual({
      value: '"unsent message"',
      updatedAt: 5000,
    });
    await act(async () => {
      renderer?.unmount();
    });
  });

  test("clears the stored draft after a successful send", async () => {
    await storage.chatSettings.set(1, "draft", JSON.stringify("sent"), 100);
    let latest: ReturnType<typeof useChatDraft> | undefined;
    let renderer: ReturnType<typeof create> | undefined;

    await act(async () => {
      renderer = create(
        React.createElement(Harness, {
          onResult: (result) => {
            latest = result;
          },
        }),
      );
      await flush();
    });

    await act(async () => {
      await latest?.clearDraft();
    });
    expect(latest?.draft).toBe("");
    expect(await storage.chatSettings.get(1, "draft")).toEqual({
      value: '""',
      updatedAt: 5000,
    });
    await act(async () => {
      renderer?.unmount();
    });
  });
});
