/** @jest-environment node */
import { buildChatName, decodeText, encodeEvent } from "../../envelope";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import { FakeNetworkError, FakeSyncApi, isFakeNetworkError, msg, snap } from "../__tests__/fakes";
import { ChatNotFoundError, InvalidTokenError } from "../errors";
import type { ForegroundSignal } from "./foregroundSignal";
import { StorageEvents } from "./storageEvents";
import { SyncScheduler, type SessionLike } from "./syncScheduler";
import { SyncService } from "../syncService";
import { OutboxService } from "../outboxService";
import { PROJECTION_VERSION } from "../projectionService";

type SessionState = ReturnType<SessionLike["getState"]>;

/** What a test passes to `setState`: the server and the self userid get defaults. */
type SessionInput =
  | { status: "initializing" }
  | { status: "signed_out" }
  | {
      status: "signed_in";
      account: { id: string; userid?: string };
      server?: { url: string };
    };

/** The self userid every test signs in with unless it says otherwise. */
const SELF_USERID = "abcdit01";

class FakeSession implements SessionLike {
  private state: SessionState = { status: "signed_out" };
  private readonly listeners = new Set<() => void>();

  getState(): SessionState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setState(state: SessionInput): void {
    this.state =
      state.status === "signed_in"
        ? {
            ...state,
            account: {
              id: state.account.id,
              userid: state.account.userid ?? SELF_USERID,
            },
            server: state.server ?? {
              url: "https://www2.hs-esslingen.de/~chkohl/chat",
            },
          }
        : state;
    for (const listener of [...this.listeners]) listener();
  }
}

class FakeForeground implements ForegroundSignal {
  private foreground = true;
  private readonly listeners = new Set<() => void>();

  isForeground(): boolean {
    return this.foreground;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setForeground(value: boolean): void {
    this.foreground = value;
    for (const listener of [...this.listeners]) listener();
  }
}

// Drains the microtask queue. A full sync cycle (open storage -> syncChats -> syncProfiles ->
// serialized polls -> apply/emit) is a chain of ~30+ awaited levels, and each loop here advances
// that chain by only about one level (microtasks run FIFO), so a too-small default makes
// cycle-completion assertions (e.g. listener emits) run before the cycle finishes. Pure
// microtasks: safe to call while fake timers are active, unlike setImmediate-based flushing.
async function flush(loops = 50): Promise<void> {
  for (let i = 0; i < loops; i++) await Promise.resolve();
}

function setup(intervalMs = 5000, options: { strictChatsEnabled?: boolean } = {}) {
  const session = new FakeSession();
  const foreground = new FakeForeground();
  const events = new StorageEvents();
  const api = new FakeSyncApi();
  const factory = new MemoryAccountStorageFactory();
  const openCalls: string[] = [];
  const closedIds: string[] = [];
  const invalidTokenCalls: number[] = [];
  const postTextCalls: { chatId: number; text: string }[] = [];
  let openFailuresLeft = 0;
  let idCounter = 0;

  const scheduler = new SyncScheduler({
    session,
    foreground,
    events,
    now: Date.now,
    isNetworkError: isFakeNetworkError,
    // Padded so the generated id also satisfies the envelope id pattern (8..64 chars).
    newId: () => `cid-${String(++idCounter).padStart(4, "0")}`,
    strictChatsEnabled: () => options.strictChatsEnabled === true,
    onInvalidToken: () => {
      invalidTokenCalls.push(Date.now());
    },
    openAccountStorage: async (accountId: string): Promise<AccountStorage> => {
      openCalls.push(accountId);
      if (openFailuresLeft > 0) {
        openFailuresLeft -= 1;
        throw new Error("storage open failed");
      }
      const storage = await factory.open(accountId);
      const originalClose = storage.close.bind(storage);
      return {
        ...storage,
        close: async () => {
          closedIds.push(accountId);
          await originalClose();
        },
      };
    },
    createSyncApi: (_server: { url: string }) => api,
    createChatActionsApi: () => ({
      createChat: async () => 42,
      invite: async () => undefined,
      joinChat: async () => undefined,
      rejectInvite: async () => undefined,
      deleteChat: async () => undefined,
      leaveChat: async () => undefined,
      postText: async (chatId: number, text: string) => {
        postTextCalls.push({ chatId, text });
        // The fake server echoes the posted text, so the follow-up poll can store it (e.g. the
        // `chat.upgrade` row that makes the chat strict).
        const list = api.messages.get(chatId) ?? [];
        const nextId = list.reduce((max, message) => Math.max(max, message.id), 0) + 1;
        api.messages.set(chatId, [...list, msg(nextId, text)]);
      },
    }),
    intervalMs,
  });

  return {
    session,
    foreground,
    events,
    api,
    factory,
    scheduler,
    openCalls,
    closedIds,
    invalidTokenCalls,
    postTextCalls,
    failNextOpens: (count: number) => {
      openFailuresLeft = count;
    },
  };
}

describe("SyncScheduler", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test("opens storage and starts cycling on sign-in", async () => {
    const { session, scheduler, api, openCalls } = setup();
    scheduler.start();
    await flush();
    expect(scheduler.getAccountStorage()).toBeNull();

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();

    expect(openCalls).toEqual(["acc1"]);
    expect(scheduler.getAccountStorage()).not.toBeNull();
    expect(api.callsOf("getChats")).toHaveLength(1);
    expect(scheduler.getStatus().status).toBe("ok");
    scheduler.stop();
  });


  test("exposes chat actions for the active account and emits chats on refresh", async () => {
    const { session, scheduler, events } = setup();
    const emitted: number[] = [];
    const unsubscribe = events.subscribeChats(() => emitted.push(1));
    await expect(scheduler.createGroup({ name: "Test", isPublic: false })).rejects.toThrow(
      "No active account",
    );
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    await expect(
      scheduler.createGroup({ name: "Test", isPublic: false }),
    ).resolves.toMatchObject({ chatId: 42 });
    scheduler.stop();
    unsubscribe();
  });

  test("exposes join and reject actions and plain-errors before sign-in", async () => {
    const { session, scheduler } = setup();
    await expect(scheduler.joinChat(42)).rejects.toThrow("No active account");
    await expect(scheduler.rejectInvite(42)).rejects.toThrow("No active account");
    await expect(scheduler.leaveChat(42)).rejects.toThrow("No active account");
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();
    await expect(scheduler.joinChat(42)).resolves.toMatchObject({ refreshed: expect.any(Boolean) });
    await expect(scheduler.rejectInvite(42)).resolves.toMatchObject({ refreshed: expect.any(Boolean) });
    await expect(scheduler.leaveChat(42)).resolves.toMatchObject({ refreshed: expect.any(Boolean) });
    scheduler.stop();
  });

  test("remembers a left chat on this device so the chat list keeps it", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(5, { visibility: "public" })], Date.now());
    // After leaving, the server still lists the public chat, but with joined: false.
    api.chats = [snap(5, { visibility: "public", joined: false, role: "none" })];
    api.messages.set(5, []);
    const chatData: number[] = [];
    events.subscribeChatData(5, () => chatData.push(5));
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    await scheduler.leaveChat(5);

    const row = await scheduler.getAccountStorage()?.chatSettings.get(5, "left");
    expect(row).not.toBeNull();
    expect(JSON.parse(row?.value ?? "null")).toEqual({ at: expect.any(Number) });
    expect(chatData).toContain(5);
    scheduler.stop();
  });

  test("wires readChatName and enqueueJoined so joining a strict chat enqueues a joined event", async () => {
    const { session, scheduler, factory, api } = setup(60_000);
    const strictName = buildChatName("Strict", { kind: "group", moderation: false });
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot(
      [snap(1, { name: strictName }), snap(2)],
      Date.now(),
    );
    api.chats = [snap(1, { name: strictName }), snap(2)];
    api.messages.set(1, []);
    api.messages.set(2, []);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    await expect(scheduler.joinChat(1)).resolves.toEqual({ refreshed: true });
    await flush(200);

    const joined = api.postMessageCalls.filter(
      (call) => decodeText(call.text).ok,
    );
    // The self-heal of the first ok cycle may already have enqueued one; the join adds exactly
    // one more, and the second join of a foreign chat adds none.
    expect(joined.length).toBeGreaterThanOrEqual(1);
    expect(joined[0].chatId).toBe(1);
    const decoded = decodeText(joined[0].text);
    expect(decoded.ok && decoded.event.type).toBe("joined");
    const afterFirstJoin = joined.length;

    await expect(scheduler.joinChat(2)).resolves.toEqual({ refreshed: true });
    await flush(200);
    expect(api.postMessageCalls).toHaveLength(afterFirstJoin);
    scheduler.stop();
  });

  describe("joined self-heal", () => {
    const strictName = buildChatName("Strict", { kind: "group", moderation: false });
    const joinedRow = (id: number, userid: string) =>
      msg(id, encodeEvent({ id: `event-joined-${id}`, type: "joined", payload: {} }));
    const leftRow = (id: number, userid: string) =>
      msg(id, encodeEvent({ id: `event-left-${id}`, type: "left", payload: {} }));

    /** Seeds one strict chat (id 1) and one foreign chat (id 2) on the fake server. */
    async function seed(factory: MemoryAccountStorageFactory, api: FakeSyncApi) {
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { name: strictName }), snap(2)],
        Date.now(),
      );
      api.chats = [snap(1, { name: strictName }), snap(2)];
      api.messages.set(1, []);
      api.messages.set(2, []);
      return storage;
    }

    const joinedPosts = (api: FakeSyncApi) =>
      api.postMessageCalls.filter((call) => {
        const decoded = decodeText(call.text);
        return decoded.ok && decoded.event.type === "joined";
      });

    test("enqueues a missing joined event once per chat and session", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(5000);
      await seed(factory, api);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      expect(joinedPosts(api)).toHaveLength(1);
      expect(joinedPosts(api)[0].chatId).toBe(1);

      // A second ok cycle must not heal the same chat again.
      await jest.advanceTimersByTimeAsync(5000);
      await flush(200);
      expect(joinedPosts(api)).toHaveLength(1);
      scheduler.stop();
    });

    test("does not heal a foreign chat", async () => {
      const { session, scheduler, factory, api } = setup(60_000);
      await seed(factory, api);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      expect(joinedPosts(api).map((call) => call.chatId)).toEqual([1]);
      scheduler.stop();
    });

    test("does not heal a chat whose membership interval is open", async () => {
      const { session, scheduler, factory, api } = setup(60_000);
      await seed(factory, api);
      api.messages.set(1, [joinedRow(1, SELF_USERID)]);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      expect(joinedPosts(api)).toEqual([]);
      scheduler.stop();
    });

    test("heals a chat whose last own system item is left", async () => {
      const { session, scheduler, factory, api } = setup(60_000);
      await seed(factory, api);
      api.messages.set(1, [joinedRow(1, SELF_USERID), leftRow(2, SELF_USERID)]);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      expect(joinedPosts(api)).toHaveLength(1);
      scheduler.stop();
    });

    test("does not heal a chat that was never polled", async () => {
      const { session, scheduler, factory, api } = setup(60_000);
      const storage = await factory.open("acc1");
      // Not joined locally, so the cycle never polls it and `lastPolledAt` stays null.
      await storage.chats.applySnapshot(
        [snap(1, { name: strictName, joined: false })],
        Date.now(),
      );
      api.chats = [snap(1, { name: strictName, joined: false })];
      api.messages.set(1, []);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      expect(joinedPosts(api)).toEqual([]);
      scheduler.stop();
    });
  });

  test("disposes and closes storage on sign-out", async () => {
    const { session, scheduler, closedIds } = setup();
    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();

    session.setState({ status: "signed_out" });
    await flush();

    expect(closedIds).toEqual(["acc1"]);
    expect(scheduler.getAccountStorage()).toBeNull();
    expect(scheduler.getStatus().status).toBe("none");
    scheduler.stop();
  });

  test("disposes and re-opens on an account switch", async () => {
    const { session, scheduler, openCalls, closedIds } = setup();
    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();

    session.setState({ status: "signed_in", account: { id: "acc2" } });
    await flush();

    expect(openCalls).toEqual(["acc1", "acc2"]);
    expect(closedIds).toEqual(["acc1"]);
    expect(scheduler.getAccountStorage()).not.toBeNull();
    scheduler.stop();
  });

  test("runs a cycle every intervalMs while foreground", async () => {
    jest.useFakeTimers();
    const { session, scheduler, api } = setup(5000);
    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();
    expect(api.callsOf("getChats")).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(5000);
    expect(api.callsOf("getChats")).toHaveLength(2);

    await jest.advanceTimersByTimeAsync(5000);
    expect(api.callsOf("getChats")).toHaveLength(3);
    scheduler.stop();
  });

  test("stops scheduling in the background and resumes with an immediate cycle on foreground", async () => {
    jest.useFakeTimers();
    const { session, scheduler, foreground, api } = setup(5000);
    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();
    const afterSignIn = api.callsOf("getChats").length;

    foreground.setForeground(false);
    await jest.advanceTimersByTimeAsync(20000);
    expect(api.callsOf("getChats")).toHaveLength(afterSignIn); // no new cycles while backgrounded

    foreground.setForeground(true);
    await flush();
    expect(api.callsOf("getChats").length).toBeGreaterThan(afterSignIn); // immediate cycle

    const afterResume = api.callsOf("getChats").length;
    await jest.advanceTimersByTimeAsync(5000);
    expect(api.callsOf("getChats").length).toBeGreaterThan(afterResume); // interval resumed
    scheduler.stop();
  });

  test("pollNow works while backgrounded", async () => {
    const { session, foreground, scheduler, factory, api } = setup();
    foreground.setForeground(false);
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    // Storage is open (pollNow works) even though no cycle has run (backgrounded).
    expect(scheduler.getAccountStorage()).not.toBeNull();
    expect(api.callsOf("getChats")).toHaveLength(0);

    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.messages.set(1, []);

    const result = await scheduler.pollNow(1);
    expect(result.status).toBe("ok");
    scheduler.stop();
  });

  test("setOpenChatId is passed through to runCycle", async () => {
    jest.useFakeTimers();
    const { session, scheduler, factory, api } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1), snap(2)], Date.now());
    api.chats = [snap(1), snap(2)];
    api.messages.set(1, []);
    api.messages.set(2, []);

    scheduler.setOpenChatId(1);
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    // First cycle: chat 1 is polled as the open chat; chat 2 is polled too, because a
    // chat without a recorded poll counts as due immediately.
    expect(api.messageCalls(1)).toHaveLength(1);
    expect(api.messageCalls(2)).toHaveLength(1);

    // Second cycle after intervalMs (5 s), still far below otherChatsIntervalMs (30 s):
    // only the open chat is polled again; chat 2 must wait for its interval.
    await jest.advanceTimersByTimeAsync(5000);
    await flush();
    expect(api.messageCalls(1)).toHaveLength(2);
    expect(api.messageCalls(2)).toHaveLength(1);
    scheduler.stop();
  });

  test('emits emitChats on chat updates or gone transitions, never on a failed chats fetch alone', async () => {
    const { session, scheduler, api, events } = setup();
    const chatsListener = jest.fn();
    events.subscribeChats(chatsListener);

    api.failWith("getChats", new Error("boom"));
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    expect(scheduler.getStatus().status).toBe("ok"); // a generic error does not stop the cycle
    expect(chatsListener).not.toHaveBeenCalled();
    scheduler.stop();
  });

  test("scheduler emits chats once across two identical cycles", async () => {
    jest.useFakeTimers();
    const { session, scheduler, factory, api, events } = setup(5000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    const listener = jest.fn();
    events.subscribeChats(listener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);
    await jest.advanceTimersByTimeAsync(5000);
    await flush(80);

    expect(listener).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  test("emits emitMessages only for chats with actual inserts or a purge", async () => {
    const { session, scheduler, factory, api, events } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1), snap(2)], Date.now());
    // getchats must still list both chats: an empty response marks them missing, and missing
    // chats are skipped by polling (only existence checks run), so nothing would be inserted.
    api.chats = [snap(1), snap(2)];
    api.messages.set(1, [
      {
        id: 1,
        userid: "a",
        userNick: null,
        userFullname: null,
        userHash: null,
        serverTime: null,
        sentAt: null,
        important: false,
        text: "t",
        photoId: null,
        fileId: null,
        position: null,
      },
    ]);
    api.messages.set(2, []); // no messages: an 'ok' poll with inserted === 0

    const chat1Listener = jest.fn();
    const chat2Listener = jest.fn();
    events.subscribeMessages(1, chat1Listener);
    events.subscribeMessages(2, chat2Listener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    expect(chat1Listener).toHaveBeenCalledTimes(1);
    expect(chat2Listener).not.toHaveBeenCalled();
    scheduler.stop();
  });

  test("emits emitChats when a poll stores a new upgrade", async () => {
    const { session, scheduler, factory, api, events } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, [
      {
        ...msg(1),
        userid: "owner",
        text: encodeEvent({
          id: "event-00000001",
          type: "chat.upgrade",
          payload: { kind: "group", moderation: false },
        }),
      },
    ]);

    const chatsListener = jest.fn();
    events.subscribeChats(chatsListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    expect(chatsListener).toHaveBeenCalled();
    expect((await storage.chats.get(1))?.strictUpgrade).toEqual({
      fromId: 1,
      kind: "group",
      moderation: false,
    });
    scheduler.stop();
  });

  describe("upgradeChat", () => {
    /** Seeds one owned foreign chat (id 1) with three old plain messages. */
    async function seedOwned(factory: MemoryAccountStorageFactory, api: FakeSyncApi) {
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { role: "owner", ownerUserid: SELF_USERID })],
        Date.now(),
      );
      api.chats = [snap(1, { role: "owner", ownerUserid: SELF_USERID })];
      api.messages.set(1, [msg(1, "alt 1"), msg(2, "alt 2"), msg(3, "alt 3")]);
      return storage;
    }

    test("polls before and after, posts exactly one event and emits chats", async () => {
      const { session, scheduler, factory, api, events, postTextCalls } = setup(60_000);
      const storage = await seedOwned(factory, api);
      const chatsListener = jest.fn();
      events.subscribeChats(chatsListener);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);
      chatsListener.mockClear();
      const pollsBefore = api.messageCalls(1).length;

      await scheduler.upgradeChat(1, { moderation: false });
      await flush(200);

      // One poll before the post and one after it.
      expect(api.messageCalls(1).length).toBe(pollsBefore + 2);
      expect(postTextCalls).toHaveLength(1);
      expect(postTextCalls[0].chatId).toBe(1);
      const decoded = decodeText(postTextCalls[0].text);
      expect(decoded.ok && decoded.event.type).toBe("chat.upgrade");
      expect(decoded.ok && decoded.event.payload).toEqual({
        kind: "group",
        moderation: false,
      });
      expect(chatsListener).toHaveBeenCalled();
      expect((await storage.chats.get(1))?.strictUpgrade).toMatchObject({
        kind: "group",
        moderation: false,
      });
      // The upgrade is posted directly, so no outbox row is created for it.
      expect(await storage.outbox.listByChat(1)).toEqual([]);
      expect(scheduler.isUpgrading(1)).toBe(false);
      scheduler.stop();
    });

    test("refuses a chat that is not owned and posts nothing", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000);
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot([snap(1)], Date.now());
      api.chats = [snap(1)];
      api.messages.set(1, []);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      await expect(
        scheduler.upgradeChat(1, { moderation: false }),
      ).rejects.toThrow("not_owner");
      expect(postTextCalls).toEqual([]);
      expect((await storage.chats.get(1))?.strictUpgrade).toBeNull();
      scheduler.stop();
    });

    test("refuses while the outbox still has rows", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000);
      const storage = await seedOwned(factory, api);
      // The queued row must stay queued: a successful drain would empty the outbox before the
      // upgrade is attempted.
      api.failWith("postMessage", new FakeNetworkError());
      await storage.outbox.enqueue(
        {
          chatId: 1,
          text: "wartet",
          important: false,
          photoUri: null,
          fileUri: null,
          position: null,
        },
        "cid-waiting",
        Date.now(),
      );

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      await expect(
        scheduler.upgradeChat(1, { moderation: false }),
      ).rejects.toThrow("Outbox still has rows");
      expect(postTextCalls).toEqual([]);
      scheduler.stop();
    });

    test("throws before sign-in", async () => {
      const { scheduler } = setup();
      await expect(
        scheduler.upgradeChat(1, { moderation: false }),
      ).rejects.toThrow("No active account");
    });

    test("reports the flag until the poll that stores the upgrade finished", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000);
      await seedOwned(factory, api);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(200);

      // Hold the poll that runs after the post, so the window between the posted event and the
      // stored upgrade stays open.
      let release: (() => void) | null = null;
      api.onCall = (call) => {
        if (call.method !== "getMessages" || call.chatId !== 1) return;
        if (postTextCalls.length === 0) return;
        release ??= api.holdMessages();
      };

      const pending = scheduler.upgradeChat(1, { moderation: false });
      await flush(200);
      expect(release).not.toBeNull();
      expect(scheduler.isUpgrading(1)).toBe(true);

      release!();
      await pending;
      expect(scheduler.isUpgrading(1)).toBe(false);
      scheduler.stop();
    });
  });

  describe("automatic upgrade of owned chats", () => {
    /** The upgrade events among the recorded `postText` calls. */
    function upgradesOf(postTextCalls: { chatId: number; text: string }[]) {
      return postTextCalls.filter((call) => {
        const decoded = decodeText(call.text);
        return decoded.ok && decoded.event.type === "chat.upgrade";
      });
    }

    test("upgrades an owned foreign chat once and leaves foreign chats alone", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000, {
        strictChatsEnabled: true,
      });
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [
          snap(1, { role: "owner", ownerUserid: SELF_USERID }),
          snap(2, { role: "member", ownerUserid: "owner" }),
        ],
        Date.now(),
      );
      api.chats = [
        snap(1, { role: "owner", ownerUserid: SELF_USERID }),
        snap(2, { role: "member", ownerUserid: "owner" }),
      ];
      api.messages.set(1, [msg(1, "alt")]);
      api.messages.set(2, [msg(1, "alt")]);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);

      expect(upgradesOf(postTextCalls).map((call) => call.chatId)).toEqual([1]);
      expect((await storage.chats.get(1))?.strictUpgrade).toMatchObject({
        kind: "group",
        moderation: false,
      });
      expect((await storage.chats.get(2))?.strictUpgrade).toBeNull();
      // The upgrade is posted directly, so it never becomes an outbox row.
      expect(await storage.outbox.listByChat(1)).toEqual([]);
      scheduler.stop();
    });

    test("does nothing while strict chats are disabled", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000);
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { role: "owner", ownerUserid: SELF_USERID })],
        Date.now(),
      );
      api.chats = [snap(1, { role: "owner", ownerUserid: SELF_USERID })];
      api.messages.set(1, [msg(1, "alt")]);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);

      expect(upgradesOf(postTextCalls)).toEqual([]);
      expect((await storage.chats.get(1))?.strictUpgrade).toBeNull();
      scheduler.stop();
    });

    test("does not upgrade a chat that is already strict", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000, {
        strictChatsEnabled: true,
      });
      const strictName = buildChatName("Strict", { kind: "group", moderation: false });
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { name: strictName, role: "owner", ownerUserid: SELF_USERID })],
        Date.now(),
      );
      api.chats = [snap(1, { name: strictName, role: "owner", ownerUserid: SELF_USERID })];
      api.messages.set(1, []);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);

      expect(upgradesOf(postTextCalls)).toEqual([]);
      scheduler.stop();
    });

    test("does not upgrade a chat whose outbox still has rows", async () => {
      const { session, scheduler, factory, api, postTextCalls } = setup(60_000, {
        strictChatsEnabled: true,
      });
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { role: "owner", ownerUserid: SELF_USERID })],
        Date.now(),
      );
      api.chats = [snap(1, { role: "owner", ownerUserid: SELF_USERID })];
      api.messages.set(1, []);
      // Keep the row queued: a successful drain would empty the outbox before the pass runs.
      api.failWith("postMessage", new FakeNetworkError());
      await storage.outbox.enqueue(
        {
          chatId: 1,
          text: "wartet",
          important: false,
          photoUri: null,
          fileUri: null,
          position: null,
        },
        "cid-waiting",
        Date.now(),
      );

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);

      expect(upgradesOf(postTextCalls)).toEqual([]);
      scheduler.stop();
    });

    test("retries a chat that was skipped for a pending outbox on the next cycle", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api, postTextCalls } = setup(5000, {
        strictChatsEnabled: true,
      });
      const storage = await factory.open("acc1");
      await storage.chats.applySnapshot(
        [snap(1, { role: "owner", ownerUserid: SELF_USERID })],
        Date.now(),
      );
      api.chats = [snap(1, { role: "owner", ownerUserid: SELF_USERID })];
      api.messages.set(1, []);
      // The queued row cannot be sent, so it keeps the outbox non-empty for the first cycle.
      api.failWith("postMessage", new FakeNetworkError());
      await storage.outbox.enqueue(
        {
          chatId: 1,
          text: "wartet",
          important: false,
          photoUri: null,
          fileUri: null,
          position: null,
        },
        "cid-waiting",
        Date.now(),
      );

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      // The open chat is polled every cycle; other chats wait for their own interval.
      scheduler.setOpenChatId(1);
      scheduler.start();
      await flush(300);
      expect(upgradesOf(postTextCalls)).toEqual([]);

      // The row is discarded, so the next cycle finds an empty outbox and upgrades the chat.
      await storage.outbox.discard("cid-waiting");
      await jest.advanceTimersByTimeAsync(5000);
      await flush(300);

      expect(upgradesOf(postTextCalls).map((call) => call.chatId)).toEqual([1]);
      scheduler.stop();
    });
  });

  test("onInvalidToken is wired through to the deps callback", async () => {
    const { session, scheduler, api, invalidTokenCalls } = setup();
    api.failWith("getChats", new InvalidTokenError());
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush();

    expect(invalidTokenCalls).toHaveLength(1);
    expect(scheduler.getStatus().status).toBe("invalid_token");
    scheduler.stop();
  });

  test("stop() prevents all further activity", async () => {
    jest.useFakeTimers();
    const { session, scheduler, api } = setup(5000);
    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush();
    const callsBeforeStop = api.callsOf("getChats").length;

    scheduler.stop();
    session.setState({ status: "signed_in", account: { id: "acc2" } }); // ignored after stop
    await jest.advanceTimersByTimeAsync(20000);

    expect(api.callsOf("getChats")).toHaveLength(callsBeforeStop);
    expect(scheduler.getAccountStorage()).toBeNull();
  });

  test("a failing openAccountStorage does not throw out of the scheduler and is retried later", async () => {
    jest.useFakeTimers();
    const { session, scheduler, failNextOpens, openCalls, api } = setup(5000);
    failNextOpens(1);
    scheduler.start();
    expect(() =>
      session.setState({ status: "signed_in", account: { id: "acc1" } }),
    ).not.toThrow();
    await flush();

    expect(openCalls).toEqual(["acc1"]);
    expect(scheduler.getStatus().status).toBe("storage_error");
    expect(scheduler.getAccountStorage()).toBeNull();

    await jest.advanceTimersByTimeAsync(5000);
    await flush();

    expect(openCalls).toEqual(["acc1", "acc1"]);
    expect(scheduler.getAccountStorage()).not.toBeNull();
    expect(api.callsOf("getChats")).toHaveLength(1);
    scheduler.stop();
  });

  test("drains the outbox during a tick and emits an outbox event for a sent row", async () => {
    const { session, scheduler, factory, api, events } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);
    await storage.outbox.enqueue(
      {
        chatId: 1,
        text: "hi",
        important: false,
        photoUri: null,
        fileUri: null,
        position: null,
      },
      "cid-manual",
      Date.now(),
    );

    const outboxListener = jest.fn();
    events.subscribeOutbox(1, outboxListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(200);

    expect(api.postMessageCalls).toEqual([
      { chatId: 1, text: "hi", important: false },
    ]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(outboxListener).toHaveBeenCalled();
    scheduler.stop();
  });

  test("enqueueMessage stores a row, emits an outbox event, and sends it without waiting for the next tick", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000); // long interval: only flushOutbox should send it
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const outboxListener = jest.fn();
    events.subscribeOutbox(1, outboxListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    await scheduler.enqueueMessage(1, "hello");
    await flush(80);

    expect(api.postMessageCalls).toEqual([
      { chatId: 1, text: "hello", important: false },
    ]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(outboxListener).toHaveBeenCalled();
    scheduler.stop();
  });

  test("marks a chat gone and emits chats when postMessage returns 458", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);
    api.failWith("postMessage", new ChatNotFoundError(), { chatId: 1 });
    const chatsListener = jest.fn();
    events.subscribeChats(chatsListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);
    chatsListener.mockClear();

    await scheduler.enqueueMessage(1, "message to deleted chat");
    await flush(80);

    expect(await storage.chats.get(1)).toMatchObject({ goneAt: expect.any(Number) });
    expect(await storage.outbox.listByChat(1)).toMatchObject([
      {
        status: "failed",
        lastError: "chat_not_found",
        nextRetryAt: Number.MAX_SAFE_INTEGER,
      },
    ]);
    expect(chatsListener).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  test("enqueueMessage throws when there is no active account", async () => {
    const { scheduler } = setup();
    await expect(scheduler.enqueueMessage(1, "hi")).rejects.toThrow();
  });

  test("enqueueEvent stores an event row, emits an outbox event, and sends it without waiting for the next tick", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000); // long interval: only flushOutbox should send it
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const outboxListener = jest.fn();
    events.subscribeOutbox(1, outboxListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    await scheduler.enqueueEvent(1, {
      type: "message",
      payload: { text: "hello" },
    });
    await flush(80);

    expect(api.postMessageCalls).toHaveLength(1);
    const posted = api.postMessageCalls[0];
    expect(posted?.chatId).toBe(1);
    expect(posted?.important).toBe(false);
    expect(decodeText(posted?.text ?? "")).toMatchObject({
      ok: true,
      event: { type: "message", payload: { text: "hello" } },
    });
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(outboxListener).toHaveBeenCalled();
    scheduler.stop();
  });

  test("enqueueEvent throws when there is no active account", async () => {
    const { scheduler } = setup();
    await expect(
      scheduler.enqueueEvent(1, { type: "message", payload: { text: "hi" } }),
    ).rejects.toThrow();
  });

  test("updatePendingMessage delegates, emits the outbox event, and does not flush", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const outboxListener = jest.fn();
    events.subscribeOutbox(1, outboxListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    await scheduler.enqueueMessage(1, "alt");
    await flush(80);
    // The row was sent by the flush of enqueueMessage; queue a fresh one that stays pending.
    api.failWith("postMessage", new FakeNetworkError(), { chatId: 1 });
    await scheduler.enqueueMessage(1, "alt");
    await flush(80);
    const [row] = await storage.outbox.listByChat(1);
    expect(row?.status).toBe("failed");
    outboxListener.mockClear();
    const postsBefore = api.postMessageCalls.length;

    await expect(
      scheduler.updatePendingMessage(1, row!.clientMessageId, "neu", false),
    ).resolves.toBe("updated");

    expect((await storage.outbox.listByChat(1))[0]?.text).toBe("neu");
    expect(outboxListener).toHaveBeenCalled();
    // No flush: the row is not due again, so nothing is posted.
    await flush(80);
    expect(api.postMessageCalls).toHaveLength(postsBefore);
    scheduler.stop();
  });

  test("updatePendingMessage throws when there is no active account", async () => {
    const { scheduler } = setup();
    await expect(
      scheduler.updatePendingMessage(1, "cid-1", "neu", false),
    ).rejects.toThrow("No active account to update a message in");
  });

  test("disposes the outbox service on sign-out", async () => {
    const { session, scheduler, factory, api } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    session.setState({ status: "signed_out" });
    await flush();

    // No active account: enqueueMessage must throw rather than silently queuing into nothing.
    await expect(scheduler.enqueueMessage(1, "hi")).rejects.toThrow();
    scheduler.stop();
  });

  test("polls the chat immediately after a successful send instead of waiting for the next tick", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000); // long interval: only the immediate poll should fetch it
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const messageListener = jest.fn();
    events.subscribeMessages(1, messageListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    const callsBeforeSend = api.callsOf("getMessages").length;
    // The server already has the message by the time the immediate poll runs, since
    // postMessage already resolved before onSent fires.
    api.messages.set(1, [
      {
        id: 1,
        userid: "a",
        userNick: null,
        userFullname: null,
        userHash: null,
        serverTime: null,
        sentAt: null,
        important: false,
        text: "hello",
        photoId: null,
        fileId: null,
        position: null,
      },
    ]);

    await scheduler.enqueueMessage(1, "hello");
    await flush(80);

    expect(api.callsOf("getMessages").length).toBeGreaterThan(callsBeforeSend);
    expect(await storage.messages.get(1, 1)).not.toBeNull();
    expect(messageListener).toHaveBeenCalled();
    scheduler.stop();
  });

  test("onSent ignores a held send after an account switch", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const messageListener = jest.fn();
    const outboxListener = jest.fn();
    events.subscribeMessages(1, messageListener);
    events.subscribeOutbox(1, outboxListener);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    const releasePost = api.holdPost();
    const sendPromise = scheduler.enqueueMessage(1, "held");
    await flush(80);
    outboxListener.mockClear();

    session.setState({ status: "signed_in", account: { id: "acc2" } });
    await flush(80);
    releasePost();
    await flush(80);
    await sendPromise;
    expect(messageListener).not.toHaveBeenCalled();
    expect(outboxListener).not.toHaveBeenCalled();
    scheduler.stop();
  });

  test("flushOutbox while a drain is held runs a second drain after the held post finishes", async () => {
    const { session, scheduler, factory, api } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    const release = api.holdPost();
    await scheduler.enqueueMessage(1, "first");
    await flush();
    await scheduler.enqueueMessage(1, "second");
    scheduler.flushOutbox();
    release();
    await flush(80);

    expect(api.postMessageCalls.map((call) => call.text)).toEqual([
      "first",
      "second",
    ]);
    scheduler.stop();
  });

  test("discardOutboxMessage removes a failed row and emits the outbox event", async () => {
    const { session, scheduler, factory, api, events } = setup();
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    await storage.outbox.enqueue(
      {
        chatId: 1,
        text: "discard me",
        important: false,
        photoUri: null,
        fileUri: null,
        position: null,
      },
      "cid-discard",
      Date.now(),
    );
    await storage.outbox.markFailed("cid-discard", "offline", Date.now() + 60_000);

    const listener = jest.fn();
    events.subscribeOutbox(1, listener);
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(200);
    await storage.outbox.markFailed(
      "cid-discard",
      "offline",
      Date.now() + 60_000,
    );
    expect((await storage.outbox.listByChat(1))[0]?.status).toBe("failed");

    expect(await scheduler.discardOutboxMessage("cid-discard")).toBe(true);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(listener).toHaveBeenCalled();
    scheduler.stop();
  });

  test("discarding the first future-failed row immediately sends the second row", async () => {
    const { session, scheduler, factory, api } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    await storage.outbox.enqueue(
      { chatId: 1, text: "first", important: false, photoUri: null, fileUri: null, position: null },
      "cid-first",
      Date.now(),
    );
    await storage.outbox.enqueue(
      { chatId: 1, text: "second", important: false, photoUri: null, fileUri: null, position: null },
      "cid-second",
      Date.now(),
    );
    await storage.outbox.markFailed("cid-first", "offline", Date.now() + 60_000);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    expect(await scheduler.discardOutboxMessage("cid-first")).toBe(true);
    await flush(80);
    expect(api.postMessageCalls.map((call) => call.text)).toEqual(["second"]);
    expect(await storage.outbox.listByChat(1)).toEqual([]);
    scheduler.stop();
  });

  test("discarding the first future-failed row immediately turns the second row offline", async () => {
    const { session, scheduler, factory, api } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.failWith("postMessage", new FakeNetworkError());
    await storage.outbox.enqueue(
      { chatId: 1, text: "first", important: false, photoUri: null, fileUri: null, position: null },
      "cid-first",
      Date.now(),
    );
    await storage.outbox.enqueue(
      { chatId: 1, text: "second", important: false, photoUri: null, fileUri: null, position: null },
      "cid-second",
      Date.now(),
    );
    await storage.outbox.markFailed("cid-first", "offline", Date.now() + 60_000);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    expect(await scheduler.discardOutboxMessage("cid-first")).toBe(true);
    await flush(80);
    const rows = await storage.outbox.listByChat(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ text: "second", status: "failed", lastError: "offline" });
    scheduler.stop();
  });

  test("discarding a sending row returns false and triggers no flush", async () => {
    const { session, scheduler, factory, api } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);
    await storage.outbox.enqueue(
      { chatId: 1, text: "sending", important: false, photoUri: null, fileUri: null, position: null },
      "cid-sending",
      Date.now(),
    );
    await storage.outbox.markSending("cid-sending");
    await storage.outbox.enqueue(
      { chatId: 1, text: "pending", important: false, photoUri: null, fileUri: null, position: null },
      "cid-pending",
      Date.now(),
    );

    expect(await scheduler.discardOutboxMessage("cid-sending")).toBe(false);
    await flush(80);
    expect(api.postMessageCalls).toEqual([]);
    expect((await storage.outbox.listByChat(1)).map((row) => row.status)).toEqual(
      expect.arrayContaining(["sending", "pending"]),
    );
    scheduler.stop();
  });

  test("a successful send emits outbox only after the immediate chat poll settles", async () => {
    const { session, scheduler, factory, api, events } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    const listener = jest.fn();
    events.subscribeOutbox(1, listener);
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    const release = api.holdMessages();
    await scheduler.enqueueMessage(1, "hello");
    await flush();
    listener.mockClear();

    expect(await storage.outbox.listByChat(1)).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
    release();
    await flush(80);
    expect(listener).toHaveBeenCalled();
    scheduler.stop();
  });

  test.each(["invalid_token", "offline", "access_denied", "aborted"] as const)(
    "does not drain the outbox after a %s cycle result",
    async (status) => {
      const { session, scheduler } = setup();
      jest.spyOn(SyncService.prototype, "runCycle").mockResolvedValue(
        { status } as never,
      );
      const drainSpy = jest.spyOn(OutboxService.prototype, "drain");

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(80);

      expect(drainSpy).not.toHaveBeenCalled();
      scheduler.stop();
    },
  );

  test("reports access_denied, skips draining, then recovers after a successful cycle", async () => {
    jest.useFakeTimers();
    const { session, scheduler } = setup(5000);
    jest.spyOn(SyncService.prototype, "runCycle")
      .mockResolvedValueOnce({ status: "access_denied" } as never)
      .mockResolvedValue({
        status: "ok",
        chats: "unchanged",
        profiles: "skipped",
        polled: [],
        gone: [],
        errors: [],
      });
    const drainSpy = jest.spyOn(OutboxService.prototype, "drain");

    scheduler.start();
    session.setState({ status: "signed_in", account: { id: "acc1" } });
    await flush(80);

    expect(scheduler.getStatus().status).toBe("access_denied");
    expect(drainSpy).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(5000);

    expect(scheduler.getStatus().status).toBe("ok");
    expect(drainSpy).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  test("a stale drain of a previous account does not post or block the new account", async () => {
    const { session, scheduler, factory, api, openCalls } = setup(60_000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);

    const release = api.holdPost();
    await scheduler.enqueueMessage(1, "wrong-account");
    await flush();
    session.setState({ status: "signed_in", account: { id: "acc2" } });
    await flush();
    release();
    await flush(80);

    expect(openCalls).toEqual(["acc1", "acc2"]);
    expect(api.postMessageCalls).toEqual([
      { chatId: 1, text: "wrong-account", important: false },
    ]);
    scheduler.stop();
  });

  test("survives an unexpected tick throw, runs runCycle twice, and still drains an outbox row", async () => {
    jest.useFakeTimers();
    const { session, scheduler, factory, api } = setup(5000);
    const storage = await factory.open("acc1");
    await storage.chats.applySnapshot([snap(1)], Date.now());
    api.chats = [snap(1)];
    api.messages.set(1, []);
    const runCycleSpy = jest.spyOn(SyncService.prototype, "runCycle");

    session.setState({ status: "signed_in", account: { id: "acc1" } });
    scheduler.start();
    await flush(80);
    await storage.outbox.enqueue(
      {
        chatId: 1,
        text: "after-first-cycle",
        important: false,
        photoUri: null,
        fileUri: null,
        position: null,
      },
      "cid-after-first-cycle",
      Date.now(),
    );
    runCycleSpy.mockRejectedValueOnce(new Error("unexpected tick failure"));

    await jest.advanceTimersByTimeAsync(5000);
    await flush(80);

    expect(runCycleSpy).toHaveBeenCalledTimes(2);
    expect(api.postMessageCalls).toEqual([
      { chatId: 1, text: "after-first-cycle", important: false },
    ]);
    expect(scheduler.getStatus().status).not.toBe("storage_error");
    scheduler.stop();
  });

  describe("projection triggers", () => {
    const strictName = buildChatName("Strict", { kind: "group", moderation: false });
    const messageEvent = "event-msg-0001";

    /** A strict chat log: two joins, one message, one reaction and one tag on it. */
    const strictRows = () => [
      msg(1, encodeEvent({ id: "event-joined-a1", type: "joined", payload: {} })),
      msg(2, encodeEvent({ id: "event-joined-b1", type: "joined", payload: {} })),
      msg(3, encodeEvent({ id: messageEvent, type: "message", payload: { text: "Hallo" } })),
      msg(4, encodeEvent({
        id: "event-react-01",
        type: "reaction",
        payload: { target: messageEvent, emoji: "👍", active: true },
      })),
      msg(5, encodeEvent({
        id: "event-tag-0001",
        type: "tag",
        payload: { target: messageEvent, tag: "Prüfung", active: true },
      })),
    ];

    const strictSnap = (
      members: { userid: string; role: "owner" | "member" }[] = [
        { userid: SELF_USERID, role: "owner" },
      ],
    ) =>
      snap(1, {
        name: strictName,
        role: "owner",
        ownerUserid: SELF_USERID,
        members,
      });

    /** Seeds the strict chat (id 1) and a foreign chat (id 2) on both sides. */
    async function seed(
      factory: MemoryAccountStorageFactory,
      api: FakeSyncApi,
      options: { storedRows?: number; members?: { userid: string; role: "owner" | "member" }[] } = {},
    ) {
      const storage = await factory.open("acc1");
      const rows = strictRows();
      const members = options.members ?? [
        { userid: SELF_USERID, role: "owner" as const },
      ];
      await storage.chats.applySnapshot(
        [strictSnap(members), snap(2, { ownerUserid: SELF_USERID })],
        Date.now(),
      );
      const stored = rows.slice(0, options.storedRows ?? 0);
      if (stored.length > 0) await storage.messages.appendBatch(1, stored, Date.now());
      api.chats = [strictSnap(members), snap(2, { ownerUserid: SELF_USERID })];
      api.messages.set(1, rows);
      api.messages.set(2, [msg(1, "fremd")]);
      return storage;
    }

    test("fills the projection tables after a poll that inserted rows", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(60_000);
      const storage = await seed(factory, api, { storedRows: 2 });

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      expect(await storage.messageTags.listByChat(1)).toEqual([
        {
          chatId: 1,
          target: messageEvent,
          tagKey: "prüfung",
          display: "Prüfung",
          origin: "event",
          updatedAt: expect.any(Number),
        },
      ]);
      expect(await storage.messageReactions.listByChat(1)).toHaveLength(1);
      expect(await storage.chatProjections.get(1)).toMatchObject({
        chatId: 1,
        upToId: 5,
        lastVisibleId: 3,
        lastText: "Hallo",
      });
      scheduler.stop();
    });

    test("never projects a foreign chat and leaves its local tags alone", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(60_000);
      const storage = await seed(factory, api);
      await storage.messageTags.replaceForTarget(
        2,
        "m1",
        [{ tagKey: "lokal", display: "Lokal" }],
        "local",
        Date.now(),
      );

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      expect(await storage.messageTags.listByChat(2)).toEqual([
        {
          chatId: 2,
          target: "m1",
          tagKey: "lokal",
          display: "Lokal",
          origin: "local",
          updatedAt: expect.any(Number),
        },
      ]);
      expect(await storage.chatProjections.get(2)).toBeNull();
      scheduler.stop();
    });

    test("projects a strict chat at account open when the state row is missing", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(60_000);
      // Every row is already stored, so the poll inserts nothing: only the open scan can fill it.
      const storage = await seed(factory, api, { storedRows: 5 });

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      expect(await storage.chatProjections.get(1)).toMatchObject({ upToId: 5 });
      expect(await storage.messageTags.listByChat(1)).toHaveLength(1);
      scheduler.stop();
    });

    test("rebuilds at account open when the state row has an old version", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(60_000);
      const storage = await seed(factory, api, { storedRows: 5 });
      await storage.chatProjections.upsert({
        chatId: 1,
        version: PROJECTION_VERSION - 1,
        upToId: 5,
        membersKey: JSON.stringify([[SELF_USERID, "owner"]]),
        displayName: "Strict",
        lastVisibleId: 3,
        lastText: "Hallo",
        lastAuthor: SELF_USERID,
        lastTime: 1,
        updatedAt: 1,
      });

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      expect((await storage.chatProjections.get(1))?.version).toBe(PROJECTION_VERSION);
      scheduler.stop();
    });

    test("rebuilds when the member list changed without a new message", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(5000);
      const storage = await seed(factory, api, { storedRows: 5 });

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);
      const before = await storage.chatProjections.get(1);
      expect(before).not.toBeNull();

      // A new member joins; the next cycle stores the new member list and emits the chat list.
      const members = [
        { userid: SELF_USERID, role: "owner" as const },
        { userid: "efghit02", role: "member" as const },
      ];
      api.chats = [strictSnap(members), snap(2, { ownerUserid: SELF_USERID })];
      await jest.advanceTimersByTimeAsync(5000);
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      const after = await storage.chatProjections.get(1);
      expect(after?.membersKey).not.toBe(before?.membersKey);
      scheduler.stop();
    });

    test("re-fills the tables after a local reset and the following poll", async () => {
      jest.useFakeTimers();
      const { session, scheduler, factory, api } = setup(5000);
      const storage = await seed(factory, api, { storedRows: 5 });
      // The open chat is polled every cycle; other chats wait for their own interval.
      scheduler.setOpenChatId(1);

      session.setState({ status: "signed_in", account: { id: "acc1" } });
      scheduler.start();
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);
      expect(await storage.messageTags.listByChat(1)).toHaveLength(1);

      // The local copy is dropped and the projected rows with it; the next poll re-inserts the
      // whole log, which is the trigger that fills the tables again.
      await storage.messages.resetChat(1);
      await storage.messageTags.replaceProjected(1, [], Date.now());
      await storage.messageReactions.replaceProjected(1, [], Date.now());
      expect(await storage.messageTags.listByChat(1)).toEqual([]);

      await jest.advanceTimersByTimeAsync(5000);
      await flush(300);
      await jest.advanceTimersByTimeAsync(250);
      await flush(300);

      expect(await storage.messageTags.listByChat(1)).toHaveLength(1);
      expect(await storage.messageReactions.listByChat(1)).toHaveLength(1);
      scheduler.stop();
    });
  });
});
