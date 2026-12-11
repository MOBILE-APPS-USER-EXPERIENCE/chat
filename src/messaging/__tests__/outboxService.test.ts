/** @jest-environment node */
import { decodeText, validateEvent } from "../../envelope";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import {
  AccessDeniedError,
  ChatNotFoundError,
  InvalidTokenError,
} from "../errors";
import { OutboxService, type OutboxDeps } from "../outboxService";
import {
  FakeNetworkError,
  FakeSyncApi,
  isFakeNetworkError,
  snap,
} from "./fakes";

describe("OutboxService", () => {
  let storage: AccountStorage;
  let api: FakeSyncApi;
  let now: number;
  let current: boolean;
  let idCounter: number;
  let invalidTokenCalls: number;
  let rowChanged: number[];
  let sentChats: number[];

  beforeEach(async () => {
    storage = await new MemoryAccountStorageFactory().open("acc");
    await storage.chats.applySnapshot([snap(1), snap(2)], 0);
    api = new FakeSyncApi();
    now = 1000;
    current = true;
    idCounter = 0;
    invalidTokenCalls = 0;
    rowChanged = [];
    sentChats = [];
  });

  function createService(
    overrideApi: FakeSyncApi = api,
    extra: Partial<OutboxDeps> = {},
  ): OutboxService {
    return new OutboxService({
      api: overrideApi,
      storage,
      now: () => now,
      isCurrent: () => current,
      isNetworkError: isFakeNetworkError,
      onInvalidToken: () => {
        invalidTokenCalls++;
      },
      newId: () => `event-id-${++idCounter + 100}`,
      onRowChanged: (chatId) => {
        rowChanged.push(chatId);
      },
      onSent: (chatId) => {
        sentChats.push(chatId);
      },
      ...extra,
    });
  }

  async function enqueue(chatId: number, text: string): Promise<void> {
    await storage.outbox.enqueue(
      { chatId, text, important: false, photoUri: null, fileUri: null, position: null },
      `id-${++idCounter}`,
      now,
    );
  }

  it("sends an enqueued message and removes the row on success", async () => {
    const service = createService();
    await enqueue(1, "hello");
    expect(await storage.outbox.listByChat(1)).toHaveLength(1);

    await service.drain();

    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(api.postMessageCalls).toEqual([
      { chatId: 1, text: "hello", important: false },
    ]);
    expect(rowChanged).toEqual([1]);
  });

  it("calls onSent with the chat id after a successful send, and not on a failure", async () => {
    const service = createService();
    await enqueue(1, "hello");
    await service.drain();
    expect(sentChats).toEqual([1]);

    api.failWith("postMessage", new Error("boom"));
    sentChats.length = 0;
    await enqueue(2, "world");
    await service.drain();
    expect(sentChats).toEqual([]);
  });

  it("leaves a failing row failed with attempts 1 and a future nextRetryAt", async () => {
    api.failWith("postMessage", new Error("server exploded"));
    const service = createService();
    await enqueue(1, "hello");

    await service.drain();

    const [row] = await storage.outbox.listByChat(1);
    expect(row).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "server exploded",
    });
    expect(row?.nextRetryAt).toBeGreaterThan(now);
    expect(rowChanged).toEqual([1]);
  });

  it("marks a 458 row failed forever, notifies chat-gone, blocks later rows, and allows discard", async () => {
    api.failWith("postMessage", new ChatNotFoundError(), { chatId: 1 });
    const onChatGone = jest.fn();
    const service = createService(api, { onChatGone });
    await enqueue(1, "deleted chat");
    await enqueue(1, "later row");
    await enqueue(2, "other chat");

    await service.drain();

    const [failed] = await storage.outbox.listByChat(1);
    expect(failed).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "chat_not_found",
      nextRetryAt: Number.MAX_SAFE_INTEGER,
    });
    expect(onChatGone).toHaveBeenCalledWith(1);
    expect(api.callsOf("postMessage").map((call) => call.chatId)).toEqual([1, 2]);
    expect((await storage.outbox.listByChat(1))[1]?.status).toBe("pending");
    expect(await service.discard(failed!.clientMessageId)).toBe(true);
    expect((await storage.outbox.listByChat(1)).map((row) => row.text)).toEqual([
      "later row",
    ]);
  });

  it("retries a due failed row and removes it on success", async () => {
    const failingApi = new FakeSyncApi();
    failingApi.failWith("postMessage", new Error("boom"));
    const service1 = createService(failingApi);
    await enqueue(1, "hello");
    await service1.drain();

    const [failedRow] = await storage.outbox.listByChat(1);
    expect(failedRow?.status).toBe("failed");
    now = failedRow?.nextRetryAt ?? now; // make it due

    const freshApi = new FakeSyncApi();
    const service2 = createService(freshApi);
    await service2.drain();

    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(freshApi.postMessageCalls).toHaveLength(1);
  });

  it("retries an attachment-only message with the same event id and bytes after reopening", async () => {
    api.failWith("postMessage", new FakeNetworkError());
    const attachments = { photo: "data:image/png;base64,cGhvdG8=", file: "data:application/octet-stream;base64,ZmlsZQ==" };
    const first = createService();
    const id = await first.enqueueEvent(1, {
      type: "message", payload: { text: "", attachments: { photo: "Foto.png", file: "Datei.pdf" } },
    }, attachments);
    await first.drain();
    const [queued] = await storage.outbox.listByChat(1);
    expect(queued).toMatchObject({ clientMessageId: id, photoUri: attachments.photo, fileUri: attachments.file });
    now = queued.nextRetryAt ?? now;
    const reopened = new FakeSyncApi();
    await createService(reopened).drain();
    expect(reopened.postMessageCalls).toEqual([{ chatId: 1, text: queued.text, important: false, attachments }]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
  });

  it("shows a retried failed row as sending while postMessage is held", async () => {
    const service = createService();
    await enqueue(1, "hello");
    await storage.outbox.markFailed("id-1", "offline", now);
    const release = api.holdPost();
    const drainPromise = service.drain();
    for (let i = 0; i < 20 && api.callsOf("postMessage").length === 0; i++) {
      await Promise.resolve();
    }

    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("sending");
    release();
    await drainPromise;
  });

  it("does not post a due row discarded after listDue but before its turn", async () => {
    const service = createService();
    await enqueue(1, "discard me");
    const originalListDue = storage.outbox.listDue.bind(storage.outbox);
    storage.outbox.listDue = async (dueNow: number) => {
      const due = await originalListDue(dueNow);
      await storage.outbox.discard("id-1");
      return due;
    };

    await service.drain();

    expect(api.postMessageCalls).toEqual([]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
  });

  it("stops draining on an invalid token and calls onInvalidToken once", async () => {
    api.failWith("postMessage", new InvalidTokenError());
    const service = createService();
    await enqueue(1, "first");
    await enqueue(2, "second");

    await service.drain();

    expect(invalidTokenCalls).toBe(1);
    const row1 = (await storage.outbox.listByChat(1))[0];
    const row2 = (await storage.outbox.listByChat(2))[0];
    expect(row1?.status).toBe("sending"); // markSending happened before the failing send
    expect(row2?.status).toBe("pending"); // never attempted: draining stopped
    expect(rowChanged).toEqual([]);
    expect(sentChats).toEqual([]);
  });

  it("leaves a row failed on a network error without calling onInvalidToken", async () => {
    api.failWith("postMessage", new FakeNetworkError());
    const service = createService();
    await enqueue(1, "hello");

    await service.drain();

    const [row] = await storage.outbox.listByChat(1);
    expect(row).toMatchObject({ status: "failed", lastError: "offline" });
    expect(invalidTokenCalls).toBe(0);
    expect(sentChats).toEqual([]);
  });

  it("returns early without touching rows while access is blocked", async () => {
    const service = createService(api, { isAccessBlocked: () => true });
    await enqueue(1, "hello");

    await service.drain();

    expect(api.callsOf("postMessage")).toEqual([]);
    expect((await storage.outbox.listByChat(1))[0]).toMatchObject({
      status: "pending",
    });
  });

  it("marks access-denied sends failed and stops before attempting other chats", async () => {
    api.failWith("postMessage", new AccessDeniedError());
    const service = createService();
    await enqueue(1, "first");
    await enqueue(2, "second");

    await service.drain();

    const [first] = await storage.outbox.listByChat(1);
    const [second] = await storage.outbox.listByChat(2);
    expect(first).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "access_denied",
      nextRetryAt: now + 2000,
    });
    expect(second).toMatchObject({ status: "pending", attempts: 0 });
    expect(api.callsOf("postMessage")).toHaveLength(1);
    expect(rowChanged).toEqual([1]);
    expect(invalidTokenCalls).toBe(0);
  });

  it("stops the whole drain after the first network error", async () => {
    api.failWith("postMessage", new FakeNetworkError());
    const service = createService();
    await enqueue(1, "first");
    await enqueue(2, "second");

    await service.drain();

    expect(api.postMessageCalls).toEqual([]);
    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("failed");
    expect((await storage.outbox.listByChat(2))[0]?.status).toBe("pending");
  });

  it("blocks later rows of one chat after a failure but continues other chats", async () => {
    api.failWith("postMessage", new Error("boom"), { chatId: 1 });
    const service = createService();
    await enqueue(1, "first");
    await enqueue(1, "second");
    await enqueue(2, "other");

    await service.drain();

    expect(api.callsOf("postMessage").map((call) => call.chatId)).toEqual([1, 2]);
    expect((await storage.outbox.listByChat(1))[1]?.status).toBe("pending");
  });

  it("blocks later rows while an earlier row is sending or future-failed", async () => {
    const service = createService();
    await enqueue(1, "sending");
    await storage.outbox.markSending("id-1");
    await enqueue(1, "later");
    await service.drain();
    expect(api.postMessageCalls).toEqual([]);

    await storage.outbox.resetStuckSending();
    const [first] = await storage.outbox.listByChat(1);
    if (first) await storage.outbox.markFailed(first.clientMessageId, "offline", now + 5000);
    await service.drain();
    expect(api.postMessageCalls).toEqual([]);
  });

  it("remove throwing after success leaves the row sending and does not resend it", async () => {
    const service = createService();
    await enqueue(1, "hello");
    const throwingOutbox = storage.outbox;
    throwingOutbox.remove = async () => {
      throw new Error("remove failed");
    };

    await expect(service.drain()).rejects.toThrow("remove failed");

    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("sending");
    expect(api.postMessageCalls).toHaveLength(1);
  });

  it("discards only a non-sending row", async () => {
    const service = createService();
    await enqueue(1, "failed");
    await storage.outbox.markFailed("id-1", "offline", now + 1000);
    expect(await service.discard("id-1")).toBe(true);
    expect(await storage.outbox.listByChat(1)).toEqual([]);

    await enqueue(1, "sending");
    await storage.outbox.markSending("id-2");
    expect(await service.discard("id-2")).toBe(false);
    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("sending");
  });

  it("discards without writing when isCurrent() turns false mid-drain", async () => {
    const service = createService();
    await enqueue(1, "hello");
    api.onCall = (call) => {
      if (call.method === "postMessage") current = false;
    };

    await service.drain();

    const [row] = await storage.outbox.listByChat(1);
    // markSending already wrote before the call; the row is never removed or marked failed.
    expect(row?.status).toBe("sending");
    expect(rowChanged).toEqual([]);
    expect(sentChats).toEqual([]);
  });

  it("stays sending and does not post when alive becomes false directly before postMessage", async () => {
    const service = createService();
    await enqueue(1, "hello");
    const originalMarkSending = storage.outbox.markSending.bind(storage.outbox);
    storage.outbox.markSending = async (clientMessageId: string) => {
      const transitioned = await originalMarkSending(clientMessageId);
      current = false;
      return transitioned;
    };

    await service.drain();

    expect(api.postMessageCalls).toEqual([]);
    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("sending");
  });

  it("calls resetStuckSending on init()", async () => {
    await storage.outbox.enqueue(
      {
        chatId: 1,
        text: "stuck",
        important: false,
        photoUri: null,
        fileUri: null,
        position: null,
      },
      "stuck-id",
      now,
    );
    await storage.outbox.markSending("stuck-id");
    const service = createService();

    await service.init();

    const [row] = await storage.outbox.listByChat(1);
    expect(row?.status).toBe("pending");
  });

  it("drains due items across chats in one call, oldest created first", async () => {
    const service = createService();
    now = 1000;
    await enqueue(2, "second-chat-first-created");
    now = 2000;
    await enqueue(1, "first-chat-second-created");

    await service.drain();

    expect(api.postMessageCalls.map((call) => call.chatId)).toEqual([2, 1]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(await storage.outbox.listByChat(2)).toEqual([]);
    expect(sentChats).toEqual([2, 1]);
  });

  describe("enqueueEvent", () => {
    let eventCounter: number;

    beforeEach(() => {
      eventCounter = 0;
    });

    /** `newId` must produce an id that satisfies the envelope id pattern (8..64 chars). */
    function createEventService(): OutboxService {
      return createService(api, { newId: () => `event-id-${++eventCounter}` });
    }

    it("stores text that decodes to an event whose id is the clientMessageId", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, {
        type: "message",
        payload: { text: "hallo" },
      });

      const [row] = await storage.outbox.listByChat(1);
      expect(row?.clientMessageId).toBe(id);
      const decoded = decodeText(row?.text ?? "");
      expect(decoded).toMatchObject({
        ok: true,
        event: { id, type: "message", payload: { text: "hallo" } },
      });
      if (!decoded.ok) throw new Error("expected a decodable event");
      expect(validateEvent(decoded.event)).toMatchObject({ ok: true, known: true });
    });

    it("drains exactly the stored event text", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, {
        type: "reaction",
        payload: { target: "evt-1234", emoji: "👍", active: true },
      });
      const [row] = await storage.outbox.listByChat(1);

      await service.drain();

      expect(api.postMessageCalls).toEqual([
        { chatId: 1, text: row?.text, important: false },
      ]);
      expect(decodeText(api.postMessageCalls[0]?.text ?? "")).toMatchObject({
        ok: true,
        event: { id },
      });
    });

    it("posts byte-identical text after a failed attempt and a retry", async () => {
      const failingApi = new FakeSyncApi();
      failingApi.failWith("postMessage", new FakeNetworkError());
      const service = createService(failingApi, {
        newId: () => "event-id-1",
      });
      await service.enqueueEvent(1, {
        type: "message",
        payload: { text: "hallo" },
      });
      const [row] = await storage.outbox.listByChat(1);

      await service.drain();
      expect(failingApi.postMessageCalls).toEqual([]);
      expect((await storage.outbox.listByChat(1))[0]?.status).toBe("failed");

      // A retry after the backoff, on a fresh service (as after a reconnect).
      now += 60_000;
      const retryApi = new FakeSyncApi();
      const retryService = createService(retryApi, {
        newId: () => "event-id-2",
      });
      await retryService.drain();

      expect(retryApi.postMessageCalls).toEqual([
        { chatId: 1, text: row?.text, important: false },
      ]);
      expect(await storage.outbox.listByChat(1)).toEqual([]);
    });

    it("throws for an invalid payload and creates no row", async () => {
      const service = createEventService();
      await expect(
        service.enqueueEvent(1, { type: "message", payload: { text: "   " } }),
      ).rejects.toThrow("Invalid envelope event");
      expect(await storage.outbox.listByChat(1)).toEqual([]);
    });

    it("keeps per-chat order when a plain message was queued before", async () => {
      const service = createEventService();
      await enqueue(1, "plain first");
      await service.enqueueEvent(1, {
        type: "message",
        payload: { text: "event second" },
      });

      await service.drain();

      expect(api.postMessageCalls.map((call) => call.text)).toEqual([
        "plain first",
        expect.stringMatching(/^cc1\./),
      ]);
    });
  });

  describe("updatePendingMessage", () => {
    let eventCounter: number;

    beforeEach(() => {
      eventCounter = 0;
    });

    function createEventService(): OutboxService {
      return createService(api, { newId: () => `event-id-${++eventCounter}` });
    }

    it("rebuilds the message event with the same id, the trimmed text and the replyTo", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, {
        type: "message",
        payload: { text: "alt", replyTo: { eventId: "evt-1234", quote: "Zitat" } },
      });

      await expect(service.updatePendingMessage(1, id, "  neu  ")).resolves.toBe("updated");

      const [row] = await storage.outbox.listByChat(1);
      expect(row?.clientMessageId).toBe(id);
      expect(decodeText(row?.text ?? "")).toMatchObject({
        ok: true,
        event: {
          id,
          type: "message",
          payload: { text: "neu", replyTo: { eventId: "evt-1234", quote: "Zitat" } },
        },
      });
      expect(rowChanged).toEqual([1]);
    });

    it("keeps the row text when the text is unchanged", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, { type: "message", payload: { text: "alt" } });
      const [before] = await storage.outbox.listByChat(1);
      await service.updatePendingMessage(1, id, "alt");
      expect((await storage.outbox.listByChat(1))[0]?.text).toBe(before?.text);
    });

    it("rejects empty and over-long text and changes nothing", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, { type: "message", payload: { text: "alt" } });
      const [before] = await storage.outbox.listByChat(1);
      await expect(service.updatePendingMessage(1, id, "   ")).rejects.toThrow(
        "Message text must not be empty",
      );
      await expect(service.updatePendingMessage(1, id, "x".repeat(8001))).rejects.toThrow(
        "Message text is longer than 8000 characters",
      );
      expect((await storage.outbox.listByChat(1))[0]?.text).toBe(before?.text);
    });

    it("rejects a row that is not a message event", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, {
        type: "reaction",
        payload: { target: "evt-1234", emoji: "👍", active: true },
      });
      await expect(service.updatePendingMessage(1, id, "neu")).rejects.toThrow(
        "Stored outbox row is not the message event of this id",
      );
    });

    it("rejects a row that does not decode", async () => {
      const service = createService();
      await enqueue(1, "kein Ereignis");
      await expect(service.updatePendingMessage(1, "id-1", "neu")).rejects.toThrow(
        "Stored outbox row is not an envelope event",
      );
    });

    it("reports an unknown row as gone", async () => {
      const service = createEventService();
      await expect(service.updatePendingMessage(1, "unknown", "neu")).resolves.toBe("gone");
    });

    it("reports a sending row as busy and leaves it untouched", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, { type: "message", payload: { text: "alt" } });
      const [before] = await storage.outbox.listByChat(1);
      await storage.outbox.markSending(id);
      await expect(service.updatePendingMessage(1, id, "neu")).resolves.toBe("busy");
      expect((await storage.outbox.listByChat(1))[0]?.text).toBe(before?.text);
      expect(rowChanged).toEqual([]);
    });

    it("reports busy when the row turns sending between the read and the write", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, { type: "message", payload: { text: "alt" } });
      const originalListByChat = storage.outbox.listByChat.bind(storage.outbox);
      let calls = 0;
      storage.outbox.listByChat = async (chatId: number) => {
        calls += 1;
        const rows = await originalListByChat(chatId);
        if (calls === 1) await storage.outbox.markSending(id);
        return rows;
      };
      await expect(service.updatePendingMessage(1, id, "neu")).resolves.toBe("busy");
      expect(rowChanged).toEqual([]);
    });

    it("reports gone when the row disappears between the read and the write", async () => {
      const service = createEventService();
      const id = await service.enqueueEvent(1, { type: "message", payload: { text: "alt" } });
      const originalListByChat = storage.outbox.listByChat.bind(storage.outbox);
      let calls = 0;
      storage.outbox.listByChat = async (chatId: number) => {
        calls += 1;
        const rows = await originalListByChat(chatId);
        if (calls === 1) await storage.outbox.remove(id);
        return rows;
      };
      await expect(service.updatePendingMessage(1, id, "neu")).resolves.toBe("gone");
    });
  });
});
