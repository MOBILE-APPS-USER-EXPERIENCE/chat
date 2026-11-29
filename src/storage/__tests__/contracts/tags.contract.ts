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

    const tag = (tagKey: string, display = tagKey) => ({ tagKey, display });

    beforeEach(async () => {
      storage = await make();
      await storage.chats.applySnapshot([snapshot(1), snapshot(2)], 1000);
    });

    it("lists nothing for a chat without tags", async () => {
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect(await storage.messageTags.listAll()).toEqual([]);
    });

    it("replaces the whole set of one target and stores origin and timestamp", async () => {
      await storage.messageTags.replaceForTarget(
        1,
        "m5",
        [tag("pruefung", "Prüfung"), tag("wichtig", "Wichtig")],
        "local",
        100,
      );
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "pruefung",
          display: "Prüfung",
          origin: "local",
          updatedAt: 100,
        },
        {
          chatId: 1,
          target: "m5",
          tagKey: "wichtig",
          display: "Wichtig",
          origin: "local",
          updatedAt: 100,
        },
      ]);
    });

    it("replaces a previous set of the same target and leaves other targets alone", async () => {
      await storage.messageTags.replaceForTarget(
        1,
        "m5",
        [tag("a"), tag("b")],
        "local",
        100,
      );
      await storage.messageTags.replaceForTarget(1, "m6", [tag("c")], "local", 110);
      await storage.messageTags.replaceForTarget(1, "m5", [tag("d")], "local", 200);

      expect(
        (await storage.messageTags.listByChat(1)).map((row) => [
          row.target,
          row.tagKey,
          row.updatedAt,
        ]),
      ).toEqual([
        ["m5", "d", 200],
        ["m6", "c", 110],
      ]);
    });

    it("deletes the target's rows when the replacement list is empty", async () => {
      await storage.messageTags.replaceForTarget(1, "m5", [tag("a")], "local", 100);
      await storage.messageTags.replaceForTarget(1, "m5", [], "local", 200);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
    });

    it("throws for an unknown chat and changes nothing", async () => {
      await expect(
        storage.messageTags.replaceForTarget(99, "m5", [tag("a")], "local", 100),
      ).rejects.toThrow();
      expect(await storage.messageTags.listAll()).toEqual([]);
    });

    it("orders by target, then tag key, with plain code-unit comparison", async () => {
      await storage.messageTags.replaceForTarget(
        1,
        "m10",
        [tag("b"), tag("A"), tag("a")],
        "local",
        100,
      );
      await storage.messageTags.replaceForTarget(1, "m2", [tag("z")], "local", 100);
      await storage.messageTags.replaceForTarget(
        1,
        "3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071",
        [tag("x")],
        "local",
        100,
      );

      expect(
        (await storage.messageTags.listByChat(1)).map((row) => [
          row.target,
          row.tagKey,
        ]),
      ).toEqual([
        ["3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071", "x"],
        ["m10", "A"],
        ["m10", "a"],
        ["m10", "b"],
        ["m2", "z"],
      ]);
    });

    it("lists all chats for account-wide search, ordered by target then tag key", async () => {
      await storage.messageTags.replaceForTarget(1, "m5", [tag("b")], "local", 100);
      await storage.messageTags.replaceForTarget(2, "m5", [tag("a")], "local", 100);
      await storage.messageTags.replaceForTarget(2, "m1", [tag("c")], "local", 100);

      expect(
        (await storage.messageTags.listAll()).map((row) => [
          row.chatId,
          row.target,
          row.tagKey,
        ]),
      ).toEqual([
        [2, "m1", "c"],
        [2, "m5", "a"],
        [1, "m5", "b"],
      ]);
    });

    it("breaks a tie on target and tag key by ascending chat id", async () => {
      await storage.messageTags.replaceForTarget(2, "m5", [tag("a")], "local", 100);
      await storage.messageTags.replaceForTarget(1, "m5", [tag("a")], "local", 100);

      expect(
        (await storage.messageTags.listAll()).map((row) => [row.chatId, row.target, row.tagKey]),
      ).toEqual([
        [1, "m5", "a"],
        [2, "m5", "a"],
      ]);
    });

    it("replaceProjected replaces event rows and leaves local rows alone", async () => {
      await storage.messageTags.replaceForTarget(1, "m5", [tag("local")], "local", 100);
      await storage.messageTags.replaceProjected(
        1,
        [{ target: "m5", tagKey: "event", display: "Event" }],
        200,
      );

      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "event",
          display: "Event",
          origin: "event",
          updatedAt: 200,
        },
        {
          chatId: 1,
          target: "m5",
          tagKey: "local",
          display: "local",
          origin: "local",
          updatedAt: 100,
        },
      ]);

      await storage.messageTags.replaceProjected(1, [], 300);
      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "local",
          display: "local",
          origin: "local",
          updatedAt: 100,
        },
      ]);
    });

    it("replaceProjected only touches the given chat", async () => {
      await storage.messageTags.replaceProjected(
        1,
        [{ target: "m5", tagKey: "a", display: "a" }],
        100,
      );
      await storage.messageTags.replaceProjected(
        2,
        [{ target: "m5", tagKey: "b", display: "b" }],
        100,
      );
      await storage.messageTags.replaceProjected(1, [], 200);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect((await storage.messageTags.listByChat(2)).map((row) => row.tagKey)).toEqual([
        "b",
      ]);
    });

    it("replaceProjected throws for an unknown chat when it has rows to insert", async () => {
      await expect(
        storage.messageTags.replaceProjected(
          99,
          [{ target: "m5", tagKey: "a", display: "a" }],
          100,
        ),
      ).rejects.toThrow();
      expect(await storage.messageTags.listAll()).toEqual([]);
    });

    it("replaceProjected is atomic: a rejected batch leaves the previous rows", async () => {
      await storage.messageTags.replaceForTarget(1, "m5", [tag("local")], "local", 150);
      await storage.messageTags.replaceProjected(
        1,
        [{ target: "m5", tagKey: "event", display: "Event" }],
        100,
      );

      // Two rows with the same primary key cannot both be stored.
      await expect(
        storage.messageTags.replaceProjected(
          1,
          [
            { target: "m5", tagKey: "dup", display: "Dup" },
            { target: "m5", tagKey: "dup", display: "Dup again" },
          ],
          200,
        ),
      ).rejects.toThrow();

      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: "m5",
          tagKey: "event",
          display: "Event",
          origin: "event",
          updatedAt: 100,
        },
        {
          chatId: 1,
          target: "m5",
          tagKey: "local",
          display: "local",
          origin: "local",
          updatedAt: 150,
        },
      ]);
    });

    it("returns copies: mutating a returned row does not affect a later read", async () => {
      await storage.messageTags.replaceForTarget(1, "m5", [tag("a")], "local", 100);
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
      await storage.messageTags.replaceForTarget(1, "m5", [tag("a")], "local", 100);
      await storage.messageTags.replaceForTarget(2, "m5", [tag("b")], "local", 100);

      // resetChat deletes and re-inserts messages; tags reference chats, so they survive.
      await storage.messages.resetChat(1);
      expect((await storage.messageTags.listByChat(1)).map((row) => row.tagKey)).toEqual([
        "a",
      ]);

      await storage.chats.purge(1);
      expect(await storage.messageTags.listByChat(1)).toEqual([]);
      expect(await storage.messageTags.listByChat(2)).toHaveLength(1);
    });
  });
}
