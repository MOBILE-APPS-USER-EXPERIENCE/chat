import { LocalDataService, type LocalDataDeps } from "../localData";
import { buildChatName } from "../../envelope";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";

const strictName = buildChatName("Strict chat", {
  kind: "group",
  moderation: false,
});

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

  describe("setMessageTags", () => {
    it("normalises, drops empty tags and stores origin local with the injected time", async () => {
      await service.setMessageTags(1, "m5", ["  Prüfung  ", "", "   "]);
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "prüfung",
          display: "Prüfung",
          origin: "local",
          updatedAt: 5000,
        },
      ]);
    });

    it("collapses inner whitespace and de-duplicates by key, first spelling wins", async () => {
      await service.setMessageTags(1, "m5", ["Mathe  2", "mathe 2", "MATHE 2"]);
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "mathe 2",
          display: "Mathe 2",
          origin: "local",
          updatedAt: 5000,
        },
      ]);
    });

    it("replaces the previous set and emits once per write", async () => {
      await service.setMessageTags(1, "m5", ["a", "b"]);
      await service.setMessageTags(1, "m5", ["c"]);
      expect((await storage.messageTags.listByChat(1)).map((row) => row.tagKey)).toEqual([
        "c",
      ]);
      expect(events.chatData).toEqual([1, 1]);
    });

    it("deletes the target's tags for an empty list", async () => {
      await service.setMessageTags(1, "m5", ["a"]);
      await service.setMessageTags(1, "m5", []);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect(events.chatData).toEqual([1, 1]);
    });

    it("accepts exactly 20 tags and rejects 21", async () => {
      const twenty = Array.from({ length: 20 }, (_, index) => `tag ${index}`);
      await expect(service.setMessageTags(1, "m5", twenty)).resolves.toBeUndefined();
      expect(await storage.messageTags.listByChat(1)).toHaveLength(20);

      const twentyOne = [...twenty, "one more"];
      await expect(service.setMessageTags(1, "m5", twentyOne)).rejects.toThrow(
        /20/,
      );
      expect(await storage.messageTags.listByChat(1)).toHaveLength(20);
    });

    it("accepts a 40-unit tag and rejects 41", async () => {
      await expect(
        service.setMessageTags(1, "m5", ["a".repeat(40)]),
      ).resolves.toBeUndefined();
      await expect(
        service.setMessageTags(1, "m5", ["a".repeat(41)]),
      ).rejects.toThrow(/40/);
    });

    it("rejects an invalid reference and writes nothing", async () => {
      await expect(service.setMessageTags(1, "not a ref", ["a"])).rejects.toThrow(
        /reference/i,
      );
      expect(await storage.messageTags.listAll()).toEqual([]);
      expect(events.chatData).toEqual([]);
    });

    it("throws for an unknown chat and emits nothing", async () => {
      await expect(service.setMessageTags(99, "m5", ["a"])).rejects.toThrow();
      expect(events.chatData).toEqual([]);
    });

    it("throws when there is no storage", async () => {
      const withoutStorage = new LocalDataService({
        ...deps(),
        getStorage: () => null,
      });
      await expect(
        withoutStorage.setMessageTags(1, "m5", ["a"]),
      ).rejects.toThrow(/storage/i);
    });

    it("throws in a strict chat and writes nothing", async () => {
      await storage.chats.applySnapshot(
        [snapshot(1), { ...snapshot(2), name: strictName }],
        1000,
      );
      await expect(service.setMessageTags(2, "m5", ["a"])).rejects.toThrow(
        "Local writes are not allowed in a strict chat",
      );
      expect(await storage.messageTags.listAll()).toEqual([]);
      expect(events.chatData).toEqual([]);
    });
  });

  describe("toggleReaction", () => {
    it("stores the lowercase self userid and returns true, then false on the second toggle", async () => {
      await expect(service.toggleReaction(1, "m5", "👍")).resolves.toBe(true);
      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          userid: "alice",
          emoji: "👍",
          origin: "local",
          updatedAt: 5000,
        },
      ]);

      await expect(service.toggleReaction(1, "m5", "👍")).resolves.toBe(false);
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
    });

    it("emits once per toggle", async () => {
      await service.toggleReaction(1, "m5", "👍");
      await service.toggleReaction(1, "m5", "👍");
      expect(events.chatData).toEqual([1, 1]);
    });

    it("keeps other users' reactions and other emoji untouched", async () => {
      await storage.messageReactions.setReaction(1, "m5", "bob", "👍", true, "event", 1);
      await service.toggleReaction(1, "m5", "🎉");
      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [
          row.userid,
          row.emoji,
        ]),
      ).toEqual([
        ["alice", "🎉"],
        ["bob", "👍"],
      ]);
    });

    it("rejects an emoji longer than 16 units and an empty one", async () => {
      await expect(service.toggleReaction(1, "m5", "")).rejects.toThrow(/Emoji/);
      await expect(
        service.toggleReaction(1, "m5", "x".repeat(17)),
      ).rejects.toThrow(/Emoji/);
      expect(await storage.messageReactions.listAll()).toEqual([]);
    });

    it("rejects an invalid reference", async () => {
      await expect(service.toggleReaction(1, "nope", "👍")).rejects.toThrow(
        /reference/i,
      );
    });

    it("throws when there is no self userid", async () => {
      selfUserid = null;
      await expect(service.toggleReaction(1, "m5", "👍")).rejects.toThrow(
        /signed in/i,
      );
    });

    it("throws when there is no storage", async () => {
      const withoutStorage = new LocalDataService({
        ...deps(),
        getStorage: () => null,
      });
      await expect(
        withoutStorage.toggleReaction(1, "m5", "👍"),
      ).rejects.toThrow(/storage/i);
    });

    it("throws in a strict chat and writes nothing", async () => {
      await storage.chats.applySnapshot(
        [snapshot(1), { ...snapshot(2), name: strictName }],
        1000,
      );
      await expect(service.toggleReaction(2, "m5", "👍")).rejects.toThrow(
        "Local writes are not allowed in a strict chat",
      );
      expect(await storage.messageReactions.listAll()).toEqual([]);
      expect(events.chatData).toEqual([]);
    });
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
