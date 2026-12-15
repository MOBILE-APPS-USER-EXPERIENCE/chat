/** @jest-environment node */
import type { NewEnvelopeEvent } from "../../envelope";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import type { ChatSnapshot } from "../../storage/types";
import { ChatWriter, clipQuote, diffTags } from "../chatWriter";
import { snap } from "./fakes";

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
  let events: { chatId: number; event: NewEnvelopeEvent }[];
  let pendingUpdates: { chatId: number; clientMessageId: string; text: string }[];
  let pendingResult: "updated" | "busy" | "gone";
  let writer: ChatWriter;

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc");
    events = [];
    pendingUpdates = [];
    pendingResult = "updated";
    writer = new ChatWriter({
      getStorage: () => storage,
      sendEvent: async (chatId, event) => {
        events.push({ chatId, event });
      },
      updatePending: async (chatId, clientMessageId, text) => {
        pendingUpdates.push({ chatId, clientMessageId, text });
        return pendingResult;
      },
    });
  });

  const seed = (chats: ChatSnapshot[]) => storage.chats.applySnapshot(chats, 0);
  const readOnly = (id: number) => snap(id, { joined: false });

  describe("sendMessage", () => {
    it("sends a trimmed message event", async () => {
      await seed([snap(1)]);
      await writer.sendMessage(1, "  hallo  ");
      expect(events).toEqual([
        { chatId: 1, event: { type: "message", payload: { text: "hallo" } } },
      ]);
    });

    it("sends a reply with a clipped single-line quote", async () => {
      await seed([snap(1)]);
      await writer.sendMessage(1, "antwort", {
        target: "evt-1234",
        quote: `  ${"y".repeat(250)}  `,
      });
      expect(events[0].event).toEqual({
        type: "message",
        payload: {
          text: "antwort",
          replyTo: { eventId: "evt-1234", quote: "y".repeat(200) },
        },
      });
    });

    it("rejects an invalid reply target", async () => {
      await seed([snap(1)]);
      await expect(
        writer.sendMessage(1, "antwort", { target: "nope", quote: "zitat" }),
      ).rejects.toThrow("Invalid message reference: nope");
      expect(events).toEqual([]);
    });

    it("throws for an unknown chat and for a chat without a header", async () => {
      await seed([snap(1, { name: "Fremdes Team" })]);
      await expect(writer.sendMessage(9, "hallo")).rejects.toThrow("Unknown chat: 9");
      await expect(writer.sendMessage(1, "hallo")).rejects.toThrow("Unknown chat: 1");
      expect(events).toEqual([]);
    });

    it("throws for a chat that is not joined, missing or gone", async () => {
      await seed([readOnly(1), snap(2), snap(3)]);
      await storage.chats.markGone(2, 1000);
      await storage.chats.applySnapshot([readOnly(1), snap(2)], 1000); // chat 3 is missing now
      await storage.chats.markGone(2, 2000);
      for (const id of [1, 2, 3]) {
        await expect(writer.sendMessage(id, "hallo")).rejects.toThrow("Chat is read-only");
      }
      expect(events).toEqual([]);
    });

    it("throws for every write path in a read-only chat", async () => {
      await seed([readOnly(1)]);
      await expect(writer.toggleReaction(1, "evt-1234", "👍", false)).rejects.toThrow("Chat is read-only");
      await expect(writer.markRead(1, "evt-1234")).rejects.toThrow("Chat is read-only");
      await expect(writer.setTags(1, "evt-1234", ["a"], [])).rejects.toThrow("Chat is read-only");
      await expect(writer.setQuestion(1, "evt-1234", true)).rejects.toThrow("Chat is read-only");
      await expect(writer.editMessage(1, "evt-1234", "neu")).rejects.toThrow("Chat is read-only");
      await expect(writer.deleteMessage(1, "evt-1234")).rejects.toThrow("Chat is read-only");
      expect(events).toEqual([]);
    });
  });

  describe("toggleReaction", () => {
    it("sends the opposite active flag", async () => {
      await seed([snap(1)]);
      await writer.toggleReaction(1, "evt-1234", "👍", true);
      await writer.toggleReaction(1, "evt-1234", "👍", false);
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "reaction", payload: { target: "evt-1234", emoji: "👍", active: false } },
        { type: "reaction", payload: { target: "evt-1234", emoji: "👍", active: true } },
      ]);
    });
  });

  describe("markRead", () => {
    it("sends a read event for the last message the user has seen", async () => {
      await seed([snap(1)]);
      await writer.markRead(1, "evt-1234");
      expect(events).toEqual([
        { chatId: 1, event: { type: "read", payload: { target: "evt-1234" } } },
      ]);
    });

    it("rejects an invalid target", async () => {
      await seed([snap(1)]);
      await expect(writer.markRead(1, "nope")).rejects.toThrow("Only messages with an event id can be changed");
      expect(events).toEqual([]);
    });
  });

  describe("setQuestion / setVote (ADR-009)", () => {
    it("sends question and vote events", async () => {
      await seed([snap(1)]);
      await writer.setQuestion(1, "evt-1234", true);
      await writer.setVote(1, "evt-1234", false);
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "question", payload: { target: "evt-1234", active: true } },
        { type: "vote", payload: { target: "evt-1234", active: false } },
      ]);
    });

    it("sends a forum vote through the existing event path", async () => {
      await seed([snap(1)]);
      await writer.setVote(1, "evt-1234", true, -1);
      expect(events).toEqual([
        { chatId: 1, event: { type: "vote", payload: { target: "evt-1234", active: true, value: -1 } } },
      ]);
    });
  });

  describe("setReminder (ADR-013)", () => {
    it("trims title and note and drops an empty note", async () => {
      await seed([snap(1)]);
      await writer.setReminder(1, { rid: "rem-00001", title: " Abgabe ", due: 5, note: " Raum B ", state: "open" });
      await writer.setReminder(1, { rid: "rem-00001", title: "Abgabe", due: 5, note: "  ", state: "done" });
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "reminder", payload: { rid: "rem-00001", title: "Abgabe", due: 5, note: "Raum B", state: "open" } },
        { type: "reminder", payload: { rid: "rem-00001", title: "Abgabe", due: 5, state: "done" } },
      ]);
    });

    it("refuses an empty title", async () => {
      await seed([snap(1)]);
      await expect(writer.setReminder(1, { rid: "rem-00001", title: " ", due: 5, state: "open" })).rejects.toThrow();
      expect(events).toEqual([]);
    });
  });

  describe("setTags", () => {
    it("sends removals first, then additions", async () => {
      await seed([snap(1)]);
      await writer.setTags(1, "evt-1234", ["bleibt", "neu"], ["alt", "bleibt"]);
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "tag", payload: { target: "evt-1234", tag: "alt", active: false } },
        { type: "tag", payload: { target: "evt-1234", tag: "neu", active: true } },
      ]);
    });

    it("sends a spelling change as one addition with the new spelling", async () => {
      await seed([snap(1)]);
      await writer.setTags(1, "evt-1234", ["wichtig"], ["Wichtig"]);
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "tag", payload: { target: "evt-1234", tag: "wichtig", active: true } },
      ]);
    });

    it("sends nothing for an unchanged tag set", async () => {
      await seed([snap(1)]);
      await writer.setTags(1, "evt-1234", ["a", "b"], ["b", "a"]);
      expect(events).toEqual([]);
    });

    it("rejects a tag longer than 40 units and more than 20 tags", async () => {
      await seed([snap(1)]);
      await expect(writer.setTags(1, "evt-1234", ["x".repeat(41)], [])).rejects.toThrow(
        "Tag is longer than 40 characters",
      );
      const tags = Array.from({ length: 21 }, (_, index) => `tag-${index}`);
      await expect(writer.setTags(1, "evt-1234", tags, [])).rejects.toThrow(
        "More than 20 tags for one message",
      );
      expect(events).toEqual([]);
    });

    it("accepts exactly 20 desired tags", async () => {
      await seed([snap(1)]);
      const tags = Array.from({ length: 20 }, (_, index) => `tag-${index}`);
      await writer.setTags(1, "evt-1234", tags, []);
      expect(events).toHaveLength(20);
    });
  });

  describe("editMessage and deleteMessage", () => {
    it("sends a trimmed edit event and a delete event", async () => {
      await seed([snap(1)]);
      await writer.editMessage(1, "evt-1234", "  neuer Text  ");
      await writer.deleteMessage(1, "evt-1234");
      expect(events.map((entry) => entry.event)).toEqual([
        { type: "edit", payload: { target: "evt-1234", text: "neuer Text" } },
        { type: "delete", payload: { target: "evt-1234" } },
      ]);
    });

    it("rejects a legacy m<n> and an invalid reference", async () => {
      await seed([snap(1)]);
      for (const target of ["m12", "nope"]) {
        await expect(writer.editMessage(1, target, "neu")).rejects.toThrow(
          "Only messages with an event id can be changed",
        );
        await expect(writer.deleteMessage(1, target)).rejects.toThrow(
          "Only messages with an event id can be changed",
        );
      }
      expect(events).toEqual([]);
    });

    it("rejects empty and over-long text and accepts exactly 8000 units", async () => {
      await seed([snap(1)]);
      await expect(writer.editMessage(1, "evt-1234", "   ")).rejects.toThrow("Message text must not be empty");
      await expect(writer.editMessage(1, "evt-1234", "x".repeat(8001))).rejects.toThrow(
        "Message text is longer than 8000 characters",
      );
      await writer.editMessage(1, "evt-1234", "x".repeat(8000));
      expect(events).toHaveLength(1);
    });
  });

  describe("editPendingMessage", () => {
    async function enqueueRow(chatId: number, clientMessageId: string, text: string) {
      await storage.outbox.enqueue(
        { chatId, text, important: false, photoUri: null, fileUri: null, position: null },
        clientMessageId,
        1000,
      );
    }

    it("rewrites an untouched row in place and passes the result through", async () => {
      await seed([snap(1)]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("updated");
      pendingResult = "busy";
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("busy");
      expect(pendingUpdates[0]).toEqual({ chatId: 1, clientMessageId: "cid-1", text: "neu" });
      expect(events).toEqual([]);
    });

    it("queues an edit event for a failed row", async () => {
      await seed([snap(1)]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await expect(writer.editPendingMessage(1, "cid-1", "  neu  ")).resolves.toBe("queued");
      expect(pendingUpdates).toEqual([]);
      expect(events).toEqual([
        { chatId: 1, event: { type: "edit", payload: { target: "cid-1", text: "neu" } } },
      ]);
    });

    it("queues an edit event for a pending row that was already attempted", async () => {
      await seed([snap(1)]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markSending("cid-1");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await storage.outbox.resetStuckSending();
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("queued");
    });

    it("reports a sending row as busy and a missing row as gone", async () => {
      await seed([snap(1)]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markSending("cid-1");
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).resolves.toBe("busy");
      await expect(writer.editPendingMessage(1, "nope", "neu")).resolves.toBe("gone");
      expect(pendingUpdates).toEqual([]);
      expect(events).toEqual([]);
    });

    it("rejects empty text when it has to queue an edit event", async () => {
      await seed([snap(1)]);
      await enqueueRow(1, "cid-1", "cc1.abc");
      await storage.outbox.markFailed("cid-1", "offline", 2000);
      await expect(writer.editPendingMessage(1, "cid-1", "   ")).rejects.toThrow(
        "Message text must not be empty",
      );
    });

    it("throws in a read-only chat", async () => {
      await seed([readOnly(1)]);
      await expect(writer.editPendingMessage(1, "cid-1", "neu")).rejects.toThrow("Chat is read-only");
    });
  });
});
