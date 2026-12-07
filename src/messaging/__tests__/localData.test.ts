import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import { LocalDataService, type LocalDataDeps } from "../localData";


type RecordingEvents = {
  chatData: number[];
  accountSettings: number;
  emitChatData(chatId: number): void;
  emitAccountSettings(): void;
};

function recordingEvents(): RecordingEvents {
  return {
    chatData: [],
    accountSettings: 0,
    emitChatData(chatId: number) {
      this.chatData.push(chatId);
    },
    emitAccountSettings() {
      this.accountSettings += 1;
    },
  };
}

describe("LocalDataService", () => {
  let storage: AccountStorage;
  let events: RecordingEvents;
  let now: number;
  let selfUserid: string | null;
  let service: LocalDataService;

  const snapshot = (id: number) => ({
    id,
    name: `Chat ${id}`,
    visibility: "private" as const,
    directchat: false,
    role: "member" as const,
    joined: true,
    ownerUserid: "owner",
    members: [],
  });

  const deps = (): LocalDataDeps => ({
    getStorage: () => storage,
    getSelfUserid: () => selfUserid,
    now: () => now,
    events,
  });

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc");
    await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    events = recordingEvents();
    now = 5000;
    selfUserid = "Alice";
    service = new LocalDataService(deps());
  });

  describe("account settings", () => {
    it("round-trips a JSON value and emits once per write", async () => {
      await service.writeAccountSetting("learning_status", { module: "Mathe 2" });
      expect(events.accountSettings).toBe(1);
      expect(await service.readAccountSetting("learning_status")).toEqual({
        module: "Mathe 2",
      });
      expect(await storage.accountSettings.get("learning_status")).toEqual({
        value: '{"module":"Mathe 2"}',
        updatedAt: 5000,
      });
    });

    it("returns null for an absent key", async () => {
      expect(await service.readAccountSetting("learning_status")).toBeNull();
    });

    it("returns null for a corrupt value instead of throwing", async () => {
      await storage.accountSettings.set("learning_status", "{not json", 100);
      await expect(
        service.readAccountSetting("learning_status"),
      ).resolves.toBeNull();
    });

    it("throws when there is no storage", async () => {
      const withoutStorage = new LocalDataService({
        ...deps(),
        getStorage: () => null,
      });
      await expect(
        withoutStorage.readAccountSetting("learning_status"),
      ).rejects.toThrow(/storage/i);
      await expect(
        withoutStorage.writeAccountSetting("learning_status", 1),
      ).rejects.toThrow(/storage/i);
    });
  });

  describe("chat settings", () => {
    it("round-trips a JSON value and emits chat data for that chat", async () => {
      await service.writeChatSetting(2, "hidden", { at: 1234 });
      expect(events.chatData).toEqual([2]);
      expect(await service.readChatSetting(2, "hidden")).toEqual({ at: 1234 });
      expect(await service.readChatSetting(1, "hidden")).toBeNull();
      expect(await storage.chatSettings.get(2, "hidden")).toEqual({
        value: '{"at":1234}',
        updatedAt: 5000,
      });
    });

    it("returns null for a corrupt value instead of throwing", async () => {
      await storage.chatSettings.set(1, "hidden", "{not json", 100);
      await expect(service.readChatSetting(1, "hidden")).resolves.toBeNull();
    });

    it("hides a chat with the injected time", async () => {
      await service.hideChat(1);
      expect(await service.readChatSetting(1, "hidden")).toEqual({ at: 5000 });
      expect(events.chatData).toEqual([1]);
    });

    it("rejects an unknown chat and emits nothing", async () => {
      await expect(service.writeChatSetting(99, "hidden", { at: 1 })).rejects.toThrow();
      expect(events.chatData).toEqual([]);
    });
  });
});
