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
  let writer: ChatWriter;

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc");
    plain = [];
    events = [];
    localReactions = [];
    localTags = [];
    writer = new ChatWriter({
      getStorage: () => storage,
      sendPlain: async (chatId, text) => {
        plain.push({ chatId, text });
      },
      sendEvent: async (chatId, event) => {
        events.push({ chatId, event });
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
});
