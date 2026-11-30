/** @jest-environment node */
import { buildChatName } from "../../envelope";
import type { NewEnvelopeEvent } from "../../envelope";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import type { ChatSnapshot } from "../../storage/types";
import { ChatWriter, clipQuote, diffTags } from "../chatWriter";
import { snap } from "./fakes";

const strictName = buildChatName("Strict chat", { kind: "group", moderation: false });

function chat(id: number, overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return snap(id, overrides);
}

describe("clipQuote", () => {
  it("collapses whitespace runs into single spaces and trims", () => {
    expect(clipQuote("  a \n\t b  ")).toBe("a b");
  });

  it("keeps a quote of exactly 200 units unchanged", () => {
    const quote = "x".repeat(200);
    expect(clipQuote(quote)).toBe(quote);
  });

  it("clips to 200 units", () => {
    expect(clipQuote("x".repeat(201))).toHaveLength(200);
  });

  it("does not split a surrogate pair at the clip boundary", () => {
    // 199 units plus one emoji (2 units) = 201 units; the emoji must be dropped whole.
    const quote = `${"x".repeat(199)}😀`;
    const clipped = clipQuote(quote);
    expect(clipped).toBe("x".repeat(199));
    expect(clipped.length).toBe(199);
  });
});

describe("diffTags", () => {
  it("returns nothing for an unchanged set", () => {
    expect(diffTags(["a", "b"], ["b", "a"])).toEqual({
      removals: [],
      additions: [],
    });
  });

  it("compares by key, so a case-only change is only an addition with the new spelling", () => {
    expect(diffTags(["Wichtig"], ["wichtig"])).toEqual({
      removals: [],
      additions: ["wichtig"],
    });
  });

  it("lists removals with the current spelling and additions with the new one", () => {
    expect(diffTags(["alt", "bleibt"], ["bleibt", "neu"])).toEqual({
      removals: ["alt"],
      additions: ["neu"],
    });
  });

  it("normalises both sides and drops empty tags", () => {
    expect(diffTags(["  a  b ", "   "], ["a b"])).toEqual({
      removals: [],
      additions: [],
    });
  });
});

describe("ChatWriter", () => {
  let storage: AccountStorage;
  let plain: { chatId: number; text: string }[];
  let events: { chatId: number; event: NewEnvelopeEvent }[];
  let localReactions: { chatId: number; target: string; emoji: string }[];
  let localTags: { chatId: number; target: string; tags: readonly string[] }[];
  let pendingUpdates: {
    chatId: number;
    clientMessageId: string;
    text: string;
    strict: boolean;
  }[];
  let pendingResult: "updated" | "busy" | "gone";
  let writer: ChatWriter;
  let upgrading: Set<number>;

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc");
    plain = [];
    events = [];
    localReactions = [];
    localTags = [];
    pendingUpdates = [];
    pendingResult = "updated";
    upgrading = new Set<number>();
    writer = new ChatWriter({
      getStorage: () => storage,
      sendPlain: async (chatId, text) => {
        plain.push({ chatId, text });
      },
      sendEvent: async (chatId, event) => {
        events.push({ chatId, event });
      },
      updatePending: async (chatId, clientMessageId, text, strict) => {
        pendingUpdates.push({ chatId, clientMessageId, text, strict });
        return pendingResult;
      },
      local: {
        toggleReaction: async (chatId, target, emoji) => {
          localReactions.push({ chatId, target, emoji });
          return true;
        },
        setMessageTags: async (chatId, target, tags) => {
          localTags.push({ chatId, target, tags });
        },
      },
      isUpgrading: (chatId) => upgrading.has(chatId),
    });
  });

  async function seed(chats: ChatSnapshot[]): Promise<void> {
    await storage.chats.applySnapshot(chats, 0);
  }

  describe("sendMessage", () => {
    it("sends plain text unchanged in a foreign chat", async () => {
      await seed([chat(1)]);
      await writer.sendMessage(1, "  hallo  ");
      expect(plain).toEqual([{ chatId: 1, text: "  hallo  " }]);
      expect(events).toEqual([]);
    });

    it("sends a trimmed message event in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.sendMessage(1, "  hallo  ");
      expect(plain).toEqual([]);
      expect(events).toEqual([
        { chatId: 1, event: { type: "message", payload: { text: "hallo" } } },
      ]);
    });

    it("sends a reply with a clipped single-line quote", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.sendMessage(1, "antwort", {
        target: "evt-1234",
        quote: `  ${"y".repeat(250)}  `,
      });
      expect(events).toEqual([
        {
          chatId: 1,
          event: {
            type: "message",
            payload: {
              text: "antwort",
              replyTo: { eventId: "evt-1234", quote: "y".repeat(200) },
            },
          },
        },
      ]);
    });

    it("rejects an invalid reply target in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(
        writer.sendMessage(1, "antwort", { target: "nope", quote: "zitat" }),
      ).rejects.toThrow("Invalid message reference: nope");
      expect(events).toEqual([]);
    });

    it("throws for an unknown chat", async () => {
      await seed([]);
      await expect(writer.sendMessage(9, "hallo")).rejects.toThrow(
        "Unknown chat: 9",
      );
    });

    it("throws for a strict chat that is not joined", async () => {
      await seed([chat(1, { name: strictName, joined: false })]);
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow(
        "Chat is read-only",
      );
      expect(events).toEqual([]);
    });

    it("throws for a strict chat that is missing or gone", async () => {
      await seed([chat(1, { name: strictName })]);
      await storage.chats.markGone(1, 1000);
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow(
        "Chat is read-only",
      );
    });

    it("throws for a strict chat that is missing from the chat list", async () => {
      await seed([chat(1, { name: strictName })]);
      // A snapshot without chat 1 marks it missing instead of deleting it.
      await storage.chats.applySnapshot([], 1000);
      expect(await storage.chats.get(1)).toMatchObject({
        missingSince: expect.any(Number),
      });
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow(
        "Chat is read-only",
      );
    });

    it("throws for every write in a read-only strict chat", async () => {
      await seed([chat(1, { name: strictName, joined: false })]);
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow(
        "Chat is read-only",
      );
      await expect(writer.toggleReaction(1, "evt-1234", "👍", false)).rejects.toThrow(
        "Chat is read-only",
      );
      await expect(writer.setTags(1, "evt-1234", ["a"], [])).rejects.toThrow(
        "Chat is read-only",
      );
      expect(events).toEqual([]);
      expect(localReactions).toEqual([]);
      expect(localTags).toEqual([]);
    });

    it("still writes to a foreign chat that is not joined", async () => {
      await seed([chat(1, { joined: false })]);
      await writer.sendMessage(1, "hallo");
      expect(plain).toEqual([{ chatId: 1, text: "hallo" }]);
    });
  });

  describe("upgrade guard", () => {
    it("refuses every write path while the chat is upgrading", async () => {
      await seed([chat(1), chat(2, { name: strictName })]);
      upgrading.add(1);
      upgrading.add(2);

      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow("Chat is upgrading");
      await expect(writer.toggleReaction(1, "m1", "👍", false)).rejects.toThrow(
        "Chat is upgrading",
      );
      await expect(writer.setTags(1, "m1", ["a"], [])).rejects.toThrow("Chat is upgrading");
      await expect(writer.editMessage(2, "evt-1234", "neu")).rejects.toThrow(
        "Chat is upgrading",
      );
      await expect(writer.deleteMessage(2, "evt-1234")).rejects.toThrow(
        "Chat is upgrading",
      );
      await expect(
        writer.editPendingMessage(1, "cid-1", "neu"),
      ).rejects.toThrow("Chat is upgrading");

      expect(plain).toEqual([]);
      expect(events).toEqual([]);
      expect(localReactions).toEqual([]);
      expect(localTags).toEqual([]);
      expect(pendingUpdates).toEqual([]);
    });

    it("writes again once the upgrade finished", async () => {
      await seed([chat(1)]);
      upgrading.add(1);
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow("Chat is upgrading");
      upgrading.delete(1);
      await writer.sendMessage(1, "hallo");
      expect(plain).toEqual([{ chatId: 1, text: "hallo" }]);
    });

    it("does not block a different chat", async () => {
      await seed([chat(1), chat(2)]);
      upgrading.add(1);
      await writer.sendMessage(2, "hallo");
      expect(plain).toEqual([{ chatId: 2, text: "hallo" }]);
    });
  });

  describe("toggleReaction", () => {
    it("writes a local reaction in a foreign chat", async () => {
      await seed([chat(1)]);
      await writer.toggleReaction(1, "m1", "👍", false);
      expect(localReactions).toEqual([{ chatId: 1, target: "m1", emoji: "👍" }]);
      expect(events).toEqual([]);
    });

    it("sends the opposite active flag in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.toggleReaction(1, "evt-1234", "👍", true);
      await writer.toggleReaction(1, "evt-1234", "👍", false);
      expect(localReactions).toEqual([]);
      expect(events.map((entry) => entry.event)).toEqual([
        {
          type: "reaction",
          payload: { target: "evt-1234", emoji: "👍", active: false },
        },
        {
          type: "reaction",
          payload: { target: "evt-1234", emoji: "👍", active: true },
        },
      ]);
    });
  });

  describe("setQuestion / setVote (ADR-009)", () => {
    it("sends question and vote events in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.setQuestion(1, "evt-1234", true);
      await writer.setVote(1, "evt-1234", false);
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "question", payload: { target: "evt-1234", active: true } },
        { type: "vote", payload: { target: "evt-1234", active: false } },
      ]);
    });

    it("refuses a foreign chat and sends nothing", async () => {
      await seed([chat(1)]);
      await expect(writer.setQuestion(1, "m1", true)).rejects.toThrow("strict chat");
      await expect(writer.setVote(1, "m1", true)).rejects.toThrow("strict chat");
      expect(events).toEqual([]);
    });
  });

  describe("setTags", () => {
    it("writes local tags in a foreign chat", async () => {
      await seed([chat(1)]);
      await writer.setTags(1, "m1", ["a", "b"], []);
      expect(localTags).toEqual([{ chatId: 1, target: "m1", tags: ["a", "b"] }]);
      expect(events).toEqual([]);
    });

    it("sends removals first, then additions, in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.setTags(1, "evt-1234", ["bleibt", "neu"], ["alt", "bleibt"]);
      expect(events.map((entry) => entry.event)).toEqual([
        {
          type: "tag",
          payload: { target: "evt-1234", tag: "alt", active: false },
        },
        {
          type: "tag",
          payload: { target: "evt-1234", tag: "neu", active: true },
        },
      ]);
    });

    it("sends a spelling change as one addition with the new spelling", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.setTags(1, "evt-1234", ["wichtig"], ["Wichtig"]);
      expect(events.map((entry) => entry.event)).toEqual([
        {
          type: "tag",
          payload: { target: "evt-1234", tag: "wichtig", active: true },
        },
      ]);
    });

    it("sends nothing for an unchanged tag set", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.setTags(1, "evt-1234", ["a", "b"], ["b", "a"]);
      expect(events).toEqual([]);
    });

    it("rejects a tag longer than 40 units", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(
        writer.setTags(1, "evt-1234", ["x".repeat(41)], []),
      ).rejects.toThrow("Tag is longer than 40 characters");
      expect(events).toEqual([]);
    });

    it("rejects more than 20 desired tags", async () => {
      await seed([chat(1, { name: strictName })]);
      const tags = Array.from({ length: 21 }, (_, index) => `tag-${index}`);
      await expect(writer.setTags(1, "evt-1234", tags, [])).rejects.toThrow(
        "More than 20 tags for one message",
      );
      expect(events).toEqual([]);
    });

    it("accepts exactly 20 desired tags", async () => {
      await seed([chat(1, { name: strictName })]);
      const tags = Array.from({ length: 20 }, (_, index) => `tag-${index}`);
      await writer.setTags(1, "evt-1234", tags, []);
      expect(events).toHaveLength(20);
    });
  });

  describe("editMessage", () => {
    it("sends a trimmed edit event in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.editMessage(1, "evt-1234", "  neuer Text  ");
      expect(events).toEqual([
        {
          chatId: 1,
          event: { type: "edit", payload: { target: "evt-1234", text: "neuer Text" } },
        },
      ]);
    });

    it("throws in a foreign chat", async () => {
      await seed([chat(1)]);
      await expect(writer.editMessage(1, "evt-1234", "neu")).rejects.toThrow(
        "Editing is not available in this chat",
      );
      expect(events).toEqual([]);
    });

    it("rejects a legacy row reference", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(writer.editMessage(1, "m12", "neu")).rejects.toThrow(
        "Only messages with an event id can be changed",
      );
      expect(events).toEqual([]);
    });

    it("rejects an invalid reference", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(writer.editMessage(1, "nope", "neu")).rejects.toThrow(
        "Only messages with an event id can be changed",
      );
      expect(events).toEqual([]);
    });

    it("rejects empty and over-long text", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(writer.editMessage(1, "evt-1234", "   ")).rejects.toThrow(
        "Message text must not be empty",
      );
      await expect(
        writer.editMessage(1, "evt-1234", "x".repeat(8001)),
      ).rejects.toThrow("Message text is longer than 8000 characters");
      expect(events).toEqual([]);
    });

    it("accepts exactly 8000 units", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.editMessage(1, "evt-1234", "x".repeat(8000));
      expect(events).toHaveLength(1);
    });

    it("throws in a read-only strict chat", async () => {
      await seed([chat(1, { name: strictName, joined: false })]);
      await expect(writer.editMessage(1, "evt-1234", "neu")).rejects.toThrow(
        "Chat is read-only",
      );
      expect(events).toEqual([]);
    });
  });

  describe("deleteMessage", () => {
    it("sends a delete event in a strict chat", async () => {
      await seed([chat(1, { name: strictName })]);
      await writer.deleteMessage(1, "evt-1234");
      expect(events).toEqual([
        { chatId: 1, event: { type: "delete", payload: { target: "evt-1234" } } },
      ]);
    });

    it("throws in a foreign chat", async () => {
      await seed([chat(1)]);
      await expect(writer.deleteMessage(1, "evt-1234")).rejects.toThrow(
        "Deleting is not available in this chat",
      );
      expect(events).toEqual([]);
    });

    it("rejects a legacy row reference", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(writer.deleteMessage(1, "m12")).rejects.toThrow(
        "Only messages with an event id can be changed",
      );
      expect(events).toEqual([]);
    });

    it("throws in a read-only strict chat", async () => {
      await seed([chat(1, { name: strictName, joined: false })]);
      await expect(writer.deleteMessage(1, "evt-1234")).rejects.toThrow(
        "Chat is read-only",
      );
      expect(events).toEqual([]);
    });
  });

  describe("editPendingMessage", () => {
    async function enqueueRow(
      chatId: number,
      clientMessageId: string,
      text: string,
    ): Promise<void> {
      await storage.outbox.enqueue(
        {
          chatId,
          text,
          important: false,
          photoUri: null,
          fileUri: null,
          position: null,
        },
        clientMessageId,
        1000,
      );
    }

    it("rewrites a plain row in place in a foreign chat", async () => {
      await seed([chat(1)]);
      await enqueueRow(1, "cid-1", "alt");
      await expect(writer.editPendingMessage(1, "cid-1", "  neu  ")).resolves.toBe("updated");
      expect(pendingUpdates).toEqual([
        { chatId: 1, clientMessageId: "cid-1", text: "  neu  ", strict: false },
      ]);
      expect(events).toEqual([]);
    });

    it("passes the result of the in-place update through", async () => {
      await seed([chat(1)]);
      await enqueueRow(1, "cid-1", "alt");
      pendingResult = "busy";
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("busy");
    });

    it("rewrites an untouched strict row in place", async () => {
      await seed([chat(1, { name: strictName })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("updated");
      expect(pendingUpdates).toEqual([
        { chatId: 1, clientMessageId: "cid-1", text: "neu", strict: true },
      ]);
      expect(events).toEqual([]);
    });

    it("queues an edit event for a failed strict row", async () => {
      await seed([chat(1, { name: strictName })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await expect(writer.editPendingMessage(1, "cid-1", "  neu  ")).resolves.toBe("queued");
      expect(pendingUpdates).toEqual([]);
      expect(events).toEqual([
        { chatId: 1, event: { type: "edit", payload: { target: "cid-1", text: "neu" } } },
      ]);
    });

    it("queues an edit event for a pending row that was already attempted", async () => {
      await seed([chat(1, { name: strictName })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markSending("cid-1");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await storage.outbox.resetStuckSending();
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("queued");
      expect(events).toHaveLength(1);
    });

    it("reports a sending row as busy", async () => {
      await seed([chat(1, { name: strictName })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markSending("cid-1");
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("busy");
      expect(pendingUpdates).toEqual([]);
      expect(events).toEqual([]);
    });

    it("reports a missing row as gone", async () => {
      await seed([chat(1, { name: strictName })]);
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("gone");
      expect(pendingUpdates).toEqual([]);
      expect(events).toEqual([]);
    });

    it("rejects empty text when it has to queue an edit event", async () => {
      await seed([chat(1, { name: strictName })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await expect(writer.editPendingMessage(1, "cid-1", "   ")).rejects.toThrow(
        "Message text must not be empty",
      );
      expect(events).toEqual([]);
    });

    it("throws in a read-only strict chat", async () => {
      await seed([chat(1, { name: strictName, joined: false })]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).rejects.toThrow(
        "Chat is read-only",
      );
      expect(pendingUpdates).toEqual([]);
    });
  });
});
