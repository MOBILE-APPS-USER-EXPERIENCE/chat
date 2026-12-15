import type { AccountStorage } from "../../ports";

/**
 * Shared contract for `AccountSettingsRepository` and `ChatSettingsRepository`. Not a test file
 * on purpose (`testMatch` only picks `*.test.ts`); the runners register it.
 */
export function settingsRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`AccountSettingsRepository (${name})`, () => {
    let storage: AccountStorage;

    beforeEach(async () => {
      storage = await make();
    });

    it("returns null for an absent key", async () => {
      expect(await storage.accountSettings.get("learning_status")).toBeNull();
    });

    it("stores a value with the injected timestamp and reads it back", async () => {
      await storage.accountSettings.set("learning_status", '{"a":1}', 100);
      expect(await storage.accountSettings.get("learning_status")).toEqual({
        value: '{"a":1}',
        updatedAt: 100,
      });
    });

    it("overwrites the value and the timestamp", async () => {
      await storage.accountSettings.set("learning_status", "first", 100);
      await storage.accountSettings.set("learning_status", "second", 200);
      expect(await storage.accountSettings.get("learning_status")).toEqual({
        value: "second",
        updatedAt: 200,
      });
    });

    it("removes a key, and removing an absent key is fine", async () => {
      await storage.accountSettings.set("learning_status", "v", 100);
      await storage.accountSettings.remove("learning_status");
      expect(await storage.accountSettings.get("learning_status")).toBeNull();
      await expect(
        storage.accountSettings.remove("learning_status"),
      ).resolves.toBeUndefined();
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.accountSettings.set("learning_status", "v", 100);
      const row = await storage.accountSettings.get("learning_status");
      if (!row) throw new Error("expected a stored setting");
      row.value = "mutated";
      row.updatedAt = 999;
      expect(await storage.accountSettings.get("learning_status")).toEqual({
        value: "v",
        updatedAt: 100,
      });
    });
  });

  describe(`ChatSettingsRepository (${name})`, () => {
    let storage: AccountStorage;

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

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("returns null for an absent key and an empty list for a chat without settings", async () => {
      expect(await storage.chatSettings.get(1, "draft")).toBeNull();
      expect(await storage.chatSettings.listByChat(1)).toEqual([]);
    });

    it("stores a value with the injected timestamp and reads it back", async () => {
      await storage.chatSettings.set(1, "draft", "hello", 100);
      expect(await storage.chatSettings.get(1, "draft")).toEqual({
        value: "hello",
        updatedAt: 100,
      });
    });

    it("overwrites the value and the timestamp", async () => {
      await storage.chatSettings.set(1, "mute", "false", 100);
      await storage.chatSettings.set(1, "mute", "true", 200);
      expect(await storage.chatSettings.get(1, "mute")).toEqual({
        value: "true",
        updatedAt: 200,
      });
    });

    it("removes a key, and removing an absent key is fine", async () => {
      await storage.chatSettings.set(1, "draft", "v", 100);
      await storage.chatSettings.remove(1, "draft");
      expect(await storage.chatSettings.get(1, "draft")).toBeNull();
      await expect(
        storage.chatSettings.remove(1, "draft"),
      ).resolves.toBeUndefined();
    });

    it("throws for an unknown chat and changes nothing", async () => {
      await expect(
        storage.chatSettings.set(99, "draft", "v", 100),
      ).rejects.toThrow();
      expect(await storage.chatSettings.listByChat(99)).toEqual([]);
      expect(await storage.chatSettings.get(99, "draft")).toBeNull();
    });

    it("lists the settings of one chat ordered by key and isolates chats", async () => {
      await storage.chatSettings.set(1, "read_marker", "5", 100);
      await storage.chatSettings.set(1, "draft", "text", 110);
      await storage.chatSettings.set(1, "mute", "true", 120);
      await storage.chatSettings.set(2, "draft", "other", 130);

      expect(await storage.chatSettings.listByChat(1)).toEqual([
        { chatId: 1, key: "draft", value: "text", updatedAt: 110 },
        { chatId: 1, key: "mute", value: "true", updatedAt: 120 },
        { chatId: 1, key: "read_marker", value: "5", updatedAt: 100 },
      ]);
      expect(await storage.chatSettings.listByChat(2)).toEqual([
        { chatId: 2, key: "draft", value: "other", updatedAt: 130 },
      ]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.chatSettings.set(1, "draft", "v", 100);
      const row = await storage.chatSettings.get(1, "draft");
      const [listed] = await storage.chatSettings.listByChat(1);
      if (!row || !listed) throw new Error("expected a stored setting");
      row.value = "mutated";
      listed.value = "mutated";
      expect(await storage.chatSettings.get(1, "draft")).toEqual({
        value: "v",
        updatedAt: 100,
      });
      expect((await storage.chatSettings.listByChat(1))[0]?.value).toBe("v");
    });

    it("cascades on chats.purge without affecting another chat", async () => {
      await storage.chatSettings.set(1, "draft", "a", 100);
      await storage.chatSettings.set(2, "draft", "b", 100);
      await storage.chats.purge(1);
      expect(await storage.chatSettings.listByChat(1)).toEqual([]);
      expect(await storage.chatSettings.listByChat(2)).toHaveLength(1);
    });

    it("persists score-poll timestamps and removes the chat timestamp with its chat", async () => {
      await storage.accountSettings.set("forum_score_poll", "123", 123);
      await storage.chatSettings.set(1, "forum_score_poll", "123", 123);
      expect((await storage.accountSettings.get("forum_score_poll"))?.value).toBe("123");
      expect((await storage.chatSettings.get(1, "forum_score_poll"))?.value).toBe("123");
      await storage.chats.purge(1);
      expect(await storage.chatSettings.get(1, "forum_score_poll")).toBeNull();
      expect((await storage.accountSettings.get("forum_score_poll"))?.value).toBe("123");
    });
  });
}
