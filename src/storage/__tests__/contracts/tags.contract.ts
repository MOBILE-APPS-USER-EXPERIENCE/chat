import type { AccountStorage } from "../../ports";

/**
 * Shared contract for `MessageTagRepository`. Not a test file on purpose (`testMatch` only picks
 * `*.test.ts`); the runners register it.
 */
export function messageTagRepositoryContract(
  name: string,
  make: () => Promise<AccountStorage>,
) {
  describe(`MessageTagRepository (${name})`, () => {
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

    const tag = (target: string, tagKey: string, display = tagKey) => ({
      target,
      tagKey,
      display,
    });

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("lists nothing for a chat without tags", async () => {
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect(await storage.messageTags.listAll()).toEqual([]);
    });

    it("stores rows with timestamp and without an origin", async () => {
      await storage.messageTags.replaceProjected(
        1,
        [tag("evt-00000001", "pruefung", "Prüfung")],
        100,
      );
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "evt-00000001",
          tagKey: "pruefung",
          display: "Prüfung",
          updatedAt: 100,
        },
      ]);
    });

    it("replaces the whole set of the chat and an empty list clears it", async () => {
      await storage.messageTags.replaceProjected(
        1,
        [tag("evt-00000001", "a"), tag("evt-00000002", "b")],
        100,
      );
      await storage.messageTags.replaceProjected(1, [tag("evt-00000003", "c")], 200);
      expect(
        (await storage.messageTags.listByChat(1)).map((row) => [row.target, row.updatedAt]),
      ).toEqual([["evt-00000003", 200]]);
      await storage.messageTags.replaceProjected(1, [], 300);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
    });

    it("only touches the given chat", async () => {
      await storage.messageTags.replaceProjected(1, [tag("evt-00000001", "a")], 100);
      await storage.messageTags.replaceProjected(2, [tag("evt-00000001", "b")], 100);
      await storage.messageTags.replaceProjected(1, [], 200);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect((await storage.messageTags.listByChat(2)).map((row) => row.tagKey)).toEqual(["b"]);
    });

    it("orders by target, then tag key, with plain code-unit comparison", async () => {
      await storage.messageTags.replaceProjected(
        1,
        [
          tag("evt-0000000b", "b"),
          tag("evt-0000000b", "A"),
          tag("evt-0000000b", "a"),
          tag("evt-0000000a", "z"),
        ],
        100,
      );
      expect(
        (await storage.messageTags.listByChat(1)).map((row) => [row.target, row.tagKey]),
      ).toEqual([
        ["evt-0000000a", "z"],
        ["evt-0000000b", "A"],
        ["evt-0000000b", "a"],
        ["evt-0000000b", "b"],
      ]);
    });

    it("lists all chats for account-wide search, ties broken by ascending chat id", async () => {
      await storage.messageTags.replaceProjected(2, [tag("evt-00000001", "a")], 100);
      await storage.messageTags.replaceProjected(1, [tag("evt-00000001", "a")], 100);
      await storage.messageTags.replaceProjected(2, [tag("evt-00000000", "c")], 100);
      expect(
        (await storage.messageTags.listAll()).map((row) => [row.chatId, row.target, row.tagKey]),
      ).toEqual([
        [2, "evt-00000000", "c"],
        [1, "evt-00000001", "a"],
        [2, "evt-00000001", "a"],
      ]);
    });

    it("throws for an unknown chat when it has rows to insert, and changes nothing", async () => {
      await expect(
        storage.messageTags.replaceProjected(99, [tag("evt-00000001", "a")], 100),
      ).rejects.toThrow();
      expect(await storage.messageTags.listAll()).toEqual([]);
      await expect(storage.messageTags.replaceProjected(99, [], 100)).resolves.toBeUndefined();
    });

    it("is atomic: a rejected batch leaves the previous rows", async () => {
      await storage.messageTags.replaceProjected(1, [tag("evt-00000001", "event", "Event")], 100);
      // Two rows with the same primary key cannot both be stored.
      await expect(
        storage.messageTags.replaceProjected(
          1,
          [tag("evt-00000001", "dup", "Dup"), tag("evt-00000001", "dup", "Dup again")],
          200,
        ),
      ).rejects.toThrow();
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "evt-00000001",
          tagKey: "event",
          display: "Event",
          updatedAt: 100,
        },
      ]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.messageTags.replaceProjected(1, [tag("evt-00000001", "a")], 100);
      const [row] = await storage.messageTags.listByChat(1);
      const [all] = await storage.messageTags.listAll();
      if (!row || !all) throw new Error("expected a stored tag");
      row.display = "mutated";
      all.tagKey = "mutated";
      expect((await storage.messageTags.listByChat(1))[0]).toMatchObject({
        tagKey: "a",
        display: "a",
      });
    });

    it("cascades on chats.purge and survives messages.resetChat", async () => {
      await storage.messageTags.replaceProjected(1, [tag("evt-00000001", "a")], 100);
      await storage.messageTags.replaceProjected(2, [tag("evt-00000001", "b")], 100);

      // resetChat deletes and re-inserts messages; tags reference chats, so they survive.
      await storage.messages.resetChat(1);
      expect((await storage.messageTags.listByChat(1)).map((row) => row.tagKey)).toEqual(["a"]);

      await storage.chats.purge(1);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect(await storage.messageTags.listByChat(2)).toHaveLength(1);
    });
  });
}
