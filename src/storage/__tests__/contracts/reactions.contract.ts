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

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("lists nothing for a chat without reactions", async () => {
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      expect(await storage.messageReactions.listAll()).toEqual([]);
    });

    it("sets a reaction with origin and timestamp", async () => {
      await storage.messageReactions.setReaction(
        1,
        "m5",
        "alice",
        "👍",
        true,
        "local",
        100,
      );
      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          userid: "alice",
          emoji: "👍",
          origin: "local",
          updatedAt: 100,
        },
      ]);
    });

    it("is idempotent for an active reaction and updates the timestamp", async () => {
      await storage.messageReactions.setReaction(
        1,
        "m5",
        "alice",
        "👍",
        true,
        "local",
        100,
      );
      await storage.messageReactions.setReaction(
        1,
        "m5",
        "alice",
        "👍",
        true,
        "local",
        200,
      );
      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          userid: "alice",
          emoji: "👍",
          origin: "local",
          updatedAt: 200,
        },
      ]);
    });

    it("deletes on an inactive reaction, and deleting an absent one is fine", async () => {
      await storage.messageReactions.setReaction(
        1,
        "m5",
        "alice",
        "👍",
        true,
        "local",
        100,
      );
      await storage.messageReactions.setReaction(
        1,
        "m5",
        "alice",
        "👍",
        false,
        "local",
        200,
      );
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      await expect(
        storage.messageReactions.setReaction(
          1,
          "m5",
          "alice",
          "👍",
          false,
          "local",
          300,
        ),
      ).resolves.toBeUndefined();
    });

    it("keeps several emoji per user and several users per target", async () => {
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m5", "alice", "🎉", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m5", "bob", "👍", true, "local", 100);

      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [
          row.userid,
          row.emoji,
        ]),
      ).toEqual([
        ["alice", "🎉"],
        ["alice", "👍"],
        ["bob", "👍"],
      ]);
    });

    it("throws for an unknown chat and changes nothing", async () => {
      await expect(
        storage.messageReactions.setReaction(
          99,
          "m5",
          "alice",
          "👍",
          true,
          "local",
          100,
        ),
      ).rejects.toThrow();
      expect(await storage.messageReactions.listAll()).toEqual([]);
    });

    it("orders by target, userid, emoji with plain code-unit comparison", async () => {
      await storage.messageReactions.setReaction(1, "m10", "bob", "a", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m10", "Alice", "b", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m10", "alice", "b", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m2", "alice", "a", true, "local", 100);

      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => [
          row.target,
          row.userid,
          row.emoji,
        ]),
      ).toEqual([
        ["m10", "Alice", "b"],
        ["m10", "alice", "b"],
        ["m10", "bob", "a"],
        ["m2", "alice", "a"],
      ]);
    });

    it("lists all chats for account-wide search", async () => {
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);
      await storage.messageReactions.setReaction(2, "m1", "bob", "👍", true, "local", 100);
      expect(
        (await storage.messageReactions.listAll()).map((row) => [row.chatId, row.target]),
      ).toEqual([
        [2, "m1"],
        [1, "m5"],
      ]);
    });

    it("breaks a tie on target, userid and emoji by ascending chat id", async () => {
      await storage.messageReactions.setReaction(2, "m5", "alice", "👍", true, "local", 100);
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);

      expect(
        (await storage.messageReactions.listAll()).map((row) => [
          row.chatId,
          row.target,
          row.userid,
          row.emoji,
        ]),
      ).toEqual([
        [1, "m5", "alice", "👍"],
        [2, "m5", "alice", "👍"],
      ]);
    });

    it("replaceProjected replaces event rows and leaves local rows alone", async () => {
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);
      await storage.messageReactions.replaceProjected(
        1,
        [{ target: "m5", userid: "bob", emoji: "🎉" }],
        200,
      );

      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          userid: "alice",
          emoji: "👍",
          origin: "local",
          updatedAt: 100,
        },
        {
          chatId: 1,
          target: "m5",
          userid: "bob",
          emoji: "🎉",
          origin: "event",
          updatedAt: 200,
        },
      ]);

      await storage.messageReactions.replaceProjected(1, [], 300);
      expect(
        (await storage.messageReactions.listByChat(1)).map((row) => row.userid),
      ).toEqual(["alice"]);
    });

    it("replaceProjected throws for an unknown chat when it has rows to insert", async () => {
      await expect(
        storage.messageReactions.replaceProjected(
          99,
          [{ target: "m5", userid: "alice", emoji: "👍" }],
          100,
        ),
      ).rejects.toThrow();
      expect(await storage.messageReactions.listAll()).toEqual([]);
    });

    it("replaceProjected is atomic: a rejected batch leaves the previous rows", async () => {
      await storage.messageReactions.replaceProjected(
        1,
        [{ target: "m5", userid: "bob", emoji: "🎉" }],
        100,
      );
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 150);

      // Two rows with the same primary key cannot both be stored.
      await expect(
        storage.messageReactions.replaceProjected(
          1,
          [
            { target: "m5", userid: "bob", emoji: "🎉" },
            { target: "m5", userid: "bob", emoji: "🎉" },
          ],
          200,
        ),
      ).rejects.toThrow();

      expect(await storage.messageReactions.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          userid: "alice",
          emoji: "👍",
          origin: "local",
          updatedAt: 150,
        },
        {
          chatId: 1,
          target: "m5",
          userid: "bob",
          emoji: "🎉",
          origin: "event",
          updatedAt: 100,
        },
      ]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);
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
      await storage.messageReactions.setReaction(1, "m5", "alice", "👍", true, "local", 100);
      await storage.messageReactions.setReaction(2, "m5", "alice", "👍", true, "local", 100);

      await storage.messages.resetChat(1);
      expect(await storage.messageReactions.listByChat(1)).toHaveLength(1);

      await storage.chats.purge(1);
      expect(await storage.messageReactions.listByChat(1)).toEqual([]);
      expect(await storage.messageReactions.listByChat(2)).toHaveLength(1);
    });
  });
}
