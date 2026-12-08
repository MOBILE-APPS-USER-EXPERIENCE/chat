import type { AccountStorage } from "../../ports";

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

export function systemAdminRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`SystemAdminRepository (${name})`, () => {
    let storage: AccountStorage;

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("replaces projected admins, lowercases ids, and clears by empty replacement", async () => {
      await storage.systemAdmins.replaceProjected(
        1,
        [
          { userid: "Owner", isOwner: true },
          { userid: "Alice", isOwner: false },
        ],
        100,
      );
      expect(await storage.systemAdmins.listByChat(1)).toEqual([
        { chatId: 1, userid: "alice", isOwner: false, updatedAt: 100 },
        { chatId: 1, userid: "owner", isOwner: true, updatedAt: 100 },
      ]);

      await storage.systemAdmins.replaceProjected(
        1,
        [{ userid: "Bob", isOwner: false }],
        200,
      );
      expect(await storage.systemAdmins.listByChat(1)).toEqual([
        { chatId: 1, userid: "bob", isOwner: false, updatedAt: 200 },
      ]);
      await storage.systemAdmins.replaceProjected(1, [], 300);
      expect(await storage.systemAdmins.listByChat(1)).toEqual([]);
    });

    it("rejects unknown chats and cascades on purge", async () => {
      await expect(
        storage.systemAdmins.replaceProjected(
          99,
          [{ userid: "alice", isOwner: false }],
          100,
        ),
      ).rejects.toThrow();
      await storage.systemAdmins.replaceProjected(
        1,
        [{ userid: "alice", isOwner: false }],
        100,
      );
      await storage.systemAdmins.replaceProjected(
        2,
        [{ userid: "bob", isOwner: false }],
        100,
      );
      await storage.chats.purge(1);
      expect(await storage.systemAdmins.listByChat(1)).toEqual([]);
      expect(await storage.systemAdmins.listByChat(2)).toHaveLength(1);
    });
  });
}

export function systemSettingRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`SystemSettingRepository (${name})`, () => {
    let storage: AccountStorage;

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("replaces JSON-valued settings by chat and key", async () => {
      await storage.systemSettings.replaceProjected(
        1,
        [
          { key: "support_url", value: '"https://example.invalid"' },
          { key: "feature", value: "true" },
        ],
        100,
      );
      expect(await storage.systemSettings.listByChat(1)).toEqual([
        { chatId: 1, key: "feature", value: "true", updatedAt: 100 },
        {
          chatId: 1,
          key: "support_url",
          value: '"https://example.invalid"',
          updatedAt: 100,
        },
      ]);
      await storage.systemSettings.replaceProjected(
        1,
        [{ key: "feature", value: "false" }],
        200,
      );
      expect(await storage.systemSettings.listByChat(1)).toEqual([
        { chatId: 1, key: "feature", value: "false", updatedAt: 200 },
      ]);
    });

    it("rejects unknown chats and cascades on purge", async () => {
      await expect(
        storage.systemSettings.replaceProjected(
          99,
          [{ key: "feature", value: "true" }],
          100,
        ),
      ).rejects.toThrow();
      await storage.systemSettings.replaceProjected(
        1,
        [{ key: "feature", value: "true" }],
        100,
      );
      await storage.systemSettings.replaceProjected(
        2,
        [{ key: "feature", value: "false" }],
        100,
      );
      await storage.chats.purge(1);
      expect(await storage.systemSettings.listByChat(1)).toEqual([]);
      expect(await storage.systemSettings.listByChat(2)).toHaveLength(1);
    });
  });
}

export function userMetadataRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`UserMetadataRepository (${name})`, () => {
    let storage: AccountStorage;

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("replaces status, bio, and avatar rows for users", async () => {
      await storage.userMetadata.replaceProjected(
        1,
        [
          { userid: "Alice", key: "status", value: "Available" },
          { userid: "alice", key: "bio", value: "About me" },
          { userid: "Alice", key: "avatar", value: "photo-1" },
        ],
        100,
      );
      expect(await storage.userMetadata.listByChat(1)).toEqual([
        { chatId: 1, userid: "alice", key: "avatar", value: "photo-1", updatedAt: 100 },
        { chatId: 1, userid: "alice", key: "bio", value: "About me", updatedAt: 100 },
        { chatId: 1, userid: "alice", key: "status", value: "Available", updatedAt: 100 },
      ]);
      await storage.userMetadata.replaceProjected(
        1,
        [{ userid: "Alice", key: "status", value: "Busy" }],
        200,
      );
      expect(await storage.userMetadata.listByChat(1)).toEqual([
        { chatId: 1, userid: "alice", key: "status", value: "Busy", updatedAt: 200 },
      ]);
    });

    it("rejects unknown chats and cascades on purge", async () => {
      await expect(
        storage.userMetadata.replaceProjected(
          99,
          [{ userid: "alice", key: "status", value: "Available" }],
          100,
        ),
      ).rejects.toThrow();
      await storage.userMetadata.replaceProjected(
        1,
        [{ userid: "alice", key: "status", value: "Available" }],
        100,
      );
      await storage.userMetadata.replaceProjected(
        2,
        [{ userid: "bob", key: "bio", value: "Hi" }],
        100,
      );
      await storage.chats.purge(1);
      expect(await storage.userMetadata.listByChat(1)).toEqual([]);
      expect(await storage.userMetadata.listByChat(2)).toHaveLength(1);
    });
  });
}
