import type { AccountStorage } from "../../ports";
import type { ChatProjectionRow } from "../../types";

/**
 * Shared contract for `ChatProjectionRepository`. Not a test file on purpose (`testMatch` only
 * picks `*.test.ts`); the runners register it.
 */
export function chatProjectionRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`ChatProjectionRepository (${name})`, () => {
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

    const row = (
      chatId: number,
      overrides: Partial<ChatProjectionRow> = {},
    ): ChatProjectionRow => ({
      chatId,
      version: 1,
      upToId: 10,
      unreadCount: 2,
      membersKey: "owner,member",
      displayName: "Chat",
      lastVisibleId: 10,
      lastText: "Hallo",
      lastAuthor: "alice",
      lastTime: 1000,
      updatedAt: 100,
      ...overrides,
    });

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("returns null for a chat that was never projected", async () => {
      expect(await storage.chatProjections.get(1)).toBeNull();
      expect(await storage.chatProjections.listAll()).toEqual([]);
    });

    it("stores and reads back every field", async () => {
      await storage.chatProjections.upsert(row(1));
      expect(await storage.chatProjections.get(1)).toEqual(row(1));
    });

    it("stores nullable summary columns as null", async () => {
      await storage.chatProjections.upsert(
        row(1, {
          displayName: null,
          lastVisibleId: null,
          lastText: null,
          lastAuthor: null,
          lastTime: null,
        }),
      );
      expect(await storage.chatProjections.get(1)).toEqual(
        row(1, {
          displayName: null,
          lastVisibleId: null,
          lastText: null,
          lastAuthor: null,
          lastTime: null,
        }),
      );
    });

    it("replaces the row of the same chat on a second upsert", async () => {
      await storage.chatProjections.upsert(row(1));
      await storage.chatProjections.upsert(
        row(1, { version: 2, upToId: 20, lastText: "Neu", updatedAt: 200 }),
      );
      expect(await storage.chatProjections.get(1)).toEqual(
        row(1, { version: 2, upToId: 20, lastText: "Neu", updatedAt: 200 }),
      );
      expect(await storage.chatProjections.listAll()).toHaveLength(1);
    });

    it("lists every chat ordered by chat id", async () => {
      await storage.chatProjections.upsert(row(2));
      await storage.chatProjections.upsert(row(1));
      expect(
        (await storage.chatProjections.listAll()).map((entry) => entry.chatId),
      ).toEqual([1, 2]);
    });

    it("throws for an unknown chat and changes nothing", async () => {
      await expect(storage.chatProjections.upsert(row(99))).rejects.toThrow();
      expect(await storage.chatProjections.listAll()).toEqual([]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.chatProjections.upsert(row(1));
      const stored = await storage.chatProjections.get(1);
      const [all] = await storage.chatProjections.listAll();
      if (!stored || !all) throw new Error("expected a stored projection");
      stored.lastText = "mutated";
      all.membersKey = "mutated";
      expect(await storage.chatProjections.get(1)).toMatchObject({
        lastText: "Hallo",
        membersKey: "owner,member",
      });
    });

    it("cascades on chats.purge and survives messages.resetChat", async () => {
      await storage.chatProjections.upsert(row(1));
      await storage.chatProjections.upsert(row(2));

      // resetChat deletes and re-inserts messages; the projection references chats, so it stays.
      await storage.messages.resetChat(1);
      expect(await storage.chatProjections.get(1)).not.toBeNull();

      await storage.chats.purge(1);
      expect(await storage.chatProjections.get(1)).toBeNull();
      expect(await storage.chatProjections.get(2)).not.toBeNull();
    });
  });
}
