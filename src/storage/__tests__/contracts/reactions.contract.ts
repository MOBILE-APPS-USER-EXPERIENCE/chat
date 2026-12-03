import type { AccountStorage } from "../../ports";

/**
 * Shared contract for `MessageReactionRepository`. Not a test file on purpose (`testMatch` only
 * picks `*.test.ts`); the runners register it.
 */
export function messageReactionRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`MessageReactionRepository (${name})`, () => {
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

    const reaction = (target: string, userid: string, emoji: string) => ({
      target,
      userid,
      emoji,
    });

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("lists nothing for a chat without reactions", async () => {
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      expect(await storage.messageReactions.listAll()).toEqual([]);
    });

    it("stores rows with timestamp and without an origin", async () => {
      await storage.messageReactions.replaceProjected(
        1,
        [reaction("evt-00000005", "alice", "👍")],
        100,
      );
      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "evt-00000005",
          userid: "alice",
          emoji: "👍",
          updatedAt: 100,
        },
      ]);
    });

    it("replaces the whole set of the chat and an empty list clears it", async () => {
      await storage.messageReactions.replaceProjected(
        1,
        [reaction("evt-00000005", "alice", "👍"), reaction("evt-00000005", "bob", "👍")],
        100,
      );
      await storage.messageReactions.replaceProjected(
        1,
        [reaction("evt-00000005", "alice", "🎉")],
        200,
      );
      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [row.userid, row.emoji, row.updatedAt]),
      ).toEqual([["alice", "🎉", 200]]);
      await storage.messageReactions.replaceProjected(1, [], 300);
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
    });

    it("keeps several emoji per user and several users per target, ordered by userid, emoji", async () => {
      await storage.messageReactions.replaceProjected(
        1,
        [
          reaction("evt-00000005", "bob", "👍"),
          reaction("evt-00000005", "alice", "👍"),
          reaction("evt-00000005", "alice", "🎉"),
        ],
        100,
      );
      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [row.userid, row.emoji]),
      ).toEqual([
        ["alice", "🎉"],
        ["alice", "👍"],
        ["bob", "👍"],
      ]);
    });

    it("orders by target, userid, emoji with plain code-unit comparison", async () => {
      await storage.messageReactions.replaceProjected(
        1,
        [
          reaction("evt-0000000b", "bob", "a"),
          reaction("evt-0000000b", "Alice", "b"),
          reaction("evt-0000000b", "alice", "b"),
          reaction("evt-0000000a", "alice", "a"),
        ],
        100,
      );
      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [row.target, row.userid, row.emoji]),
      ).toEqual([
        ["evt-0000000a", "alice", "a"],
        ["evt-0000000b", "Alice", "b"],
        ["evt-0000000b", "alice", "b"],
        ["evt-0000000b", "bob", "a"],
      ]);
    });

    it("lists all chats and breaks a tie by ascending chat id", async () => {
      await storage.messageReactions.replaceProjected(2, [reaction("evt-00000005", "alice", "👍")], 100);
      await storage.messageReactions.replaceProjected(1, [reaction("evt-00000005", "alice", "👍")], 100);
      await storage.messageReactions.replaceProjected(2, [
        reaction("evt-00000005", "alice", "👍"),
        reaction("evt-00000001", "bob", "👍"),
      ], 100);
      expect(
        (await storage.messageReactions.listAll()).map((row) => [row.chatId, row.target]),
      ).toEqual([
        [2, "evt-00000001"],
        [1, "evt-00000005"],
        [2, "evt-00000005"],
      ]);
    });

    it("only touches the given chat", async () => {
      await storage.messageReactions.replaceProjected(1, [reaction("evt-00000005", "alice", "👍")], 100);
      await storage.messageReactions.replaceProjected(2, [reaction("evt-00000005", "bob", "👍")], 100);
      await storage.messageReactions.replaceProjected(1, [], 200);
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      expect((await storage.messageReactions.listByChat(2)).map((row) => row.userid)).toEqual(["bob"]);
    });

    it("throws for an unknown chat when it has rows to insert, and changes nothing", async () => {
      await expect(
        storage.messageReactions.replaceProjected(99, [reaction("evt-00000005", "alice", "👍")], 100),
      ).rejects.toThrow();
      expect(await storage.messageReactions.listAll()).toEqual([]);
      await expect(storage.messageReactions.replaceProjected(99, [], 100)).resolves.toBeUndefined();
    });

    it("is atomic: a rejected batch leaves the previous rows", async () => {
      await storage.messageReactions.replaceProjected(1, [reaction("evt-00000005", "bob", "🎉")], 100);
      // Two rows with the same primary key cannot both be stored.
      await expect(
        storage.messageReactions.replaceProjected(
          1,
          [reaction("evt-00000005", "bob", "🎉"), reaction("evt-00000005", "bob", "🎉")],
          200,
        ),
      ).rejects.toThrow();
      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "evt-00000005",
          userid: "bob",
          emoji: "🎉",
          updatedAt: 100,
        },
      ]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.messageReactions.replaceProjected(1, [reaction("evt-00000005", "alice", "👍")], 100);
      const [row] = await storage.messageReactions.listByChat(1);
      const [all] = await storage.messageReactions.listAll();
      if (!row || !all) throw new Error("expected a stored reaction");
      row.emoji = "mutated";
      all.userid = "mutated";
      expect((await storage.messageReactions.listByChat(1))[0]).toMatchObject({
        userid: "alice",
        emoji: "👍",
      });
    });

    it("cascades on chats.purge and survives messages.resetChat", async () => {
      await storage.messageReactions.replaceProjected(1, [reaction("evt-00000005", "alice", "👍")], 100);
      await storage.messageReactions.replaceProjected(2, [reaction("evt-00000005", "alice", "👍")], 100);

      await storage.messages.resetChat(1);
      expect(await storage.messageReactions.listByChat(1)).toHaveLength(1);

      await storage.chats.purge(1);
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      expect(await storage.messageReactions.listByChat(2)).toHaveLength(1);
    });
  });
}
