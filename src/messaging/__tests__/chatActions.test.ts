/** @jest-environment node */

import {
  ChatActions,
  InviteAfterCreateError,
  type ChatActionsDeps,
} from "../chatActions";
import type { ChatActionsApi } from "../ports";
import {
  ChatActionRejectedError,
  InvalidTokenError,
  PendingOutboxError,
  StrictHeaderLostError,
  UpgradeNotAllowedError,
} from "../errors";
import { buildChatName, decodeText } from "../../envelope";
import type { ChatRow } from "../../storage/types";

class FakeChatActionsApi implements ChatActionsApi {
  chatId = 42;
  createCalls: { name: string; isPublic: boolean; directChat: boolean }[] = [];
  inviteCalls: { chatId: number; hash: string }[] = [];
  deleteCalls: number[] = [];
  createError: unknown;
  inviteError: unknown;
  joinError: unknown;
  rejectError: unknown;
  deleteError: unknown;
  joinCalls: number[] = [];
  rejectCalls: number[] = [];
  leaveCalls: number[] = [];
  postTextCalls: { chatId: number; text: string }[] = [];
  leaveError: unknown;
  postTextError: unknown;
  /** Records the order of the two calls that matter for leaving a strict chat. */
  order: string[] = [];

  async createChat(name: string, isPublic: boolean, directChat: boolean) {
    this.createCalls.push({ name, isPublic, directChat });
    if (this.createError !== undefined) throw this.createError;
    return this.chatId;
  }

  async invite(chatId: number, hash: string) {
    this.inviteCalls.push({ chatId, hash });
    if (this.inviteError !== undefined) throw this.inviteError;
  }
  async joinChat(chatId: number) {
    this.joinCalls.push(chatId);
    if (this.joinError !== undefined) throw this.joinError;
  }
  async rejectInvite(chatId: number) {
    this.rejectCalls.push(chatId);
    if (this.rejectError !== undefined) throw this.rejectError;
  }
  async deleteChat(chatId: number) {
    this.deleteCalls.push(chatId);
    if (this.deleteError !== undefined) throw this.deleteError;
  }
  async leaveChat(chatId: number) {
    this.leaveCalls.push(chatId);
    this.order.push("leave");
    if (this.leaveError !== undefined) throw this.leaveError;
  }
  async postText(chatId: number, text: string) {
    this.postTextCalls.push({ chatId, text });
    this.order.push("post");
    if (this.postTextError !== undefined) throw this.postTextError;
  }
}

/** The deps every test needs; strict chats are off and nothing is enqueued by default. */
function deps(
  api: ChatActionsApi,
  overrides: Partial<Omit<ChatActionsDeps, "api">> = {},
): ChatActionsDeps {
  return {
    api,
    refreshChats: async () => "updated",
    strictCreation: () => false,
    readChatName: async () => null,
    enqueueJoined: async () => undefined,
    isStrict: async () => false,
    hasOutboxRows: async () => false,
    readChat: async () => null,
    newId: () => "event-left-0001",
    ...overrides,
  };
}

/** A stored chat that `upgradeBlocker` allows to be upgraded. */
const upgradableChat = (overrides: Partial<ChatRow> = {}): ChatRow => ({
  id: 42,
  name: "Normal",
  visibility: "private",
  directchat: false,
  role: "owner",
  joined: true,
  ownerUserid: "abcdit01",
  firstSeenAt: 1,
  missingSince: null,
  goneAt: null,
  strictUpgrade: null,
  syncedAt: 1,
  polledUpTo: 0,
  lastPolledAt: null,
  ...overrides,
});

describe("ChatActions", () => {
  it("creates a trimmed private or public group and refreshes chats", async () => {
    const api = new FakeChatActionsApi();
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));

    await expect(
      actions.createGroup({ name: "  Test  ", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([
      { name: "Test", isPublic: false, directChat: false },
    ]);
  });

  it("validates names and hashes before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated" }));
    await expect(
      actions.createGroup({ name: " A ", isPublic: false }),
    ).rejects.toThrow();
    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: " " }),
    ).rejects.toThrow();
    expect(api.createCalls).toHaveLength(0);
  });

  it("creates a direct chat and invites with no admin key", async () => {
    const api = new FakeChatActionsApi();
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));
    await expect(
      actions.createDirectChat({
        name: " Luka – Jana ",
        inviteeHash: "AbCd1234",
      }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls[0]).toEqual({
      name: "Luka – Jana",
      isPublic: false,
      directChat: true,
    });
    expect(api.inviteCalls).toEqual([{ chatId: 42, hash: "AbCd1234" }]);
    expect(refreshChats).toHaveBeenCalledTimes(2);
  });

  it("refresh called twice on success", async () => {
    const api = new FakeChatActionsApi();
    const refreshChats = jest
      .fn()
      .mockResolvedValueOnce("updated")
      .mockResolvedValueOnce("offline");
    const actions = new ChatActions(deps(api, { refreshChats }));

    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
    expect(refreshChats).toHaveBeenCalledTimes(2);
  });

  it("refresh called once on invite failure", async () => {
    const api = new FakeChatActionsApi();
    api.inviteError = new Error("invite failed");
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));

    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).rejects.toBeInstanceOf(InviteAfterCreateError);
    expect(refreshChats).toHaveBeenCalledTimes(1);
  });

  it("wraps invite failure after creation and remains retryable", async () => {
    const api = new FakeChatActionsApi();
    api.inviteError = new Error("unknown");
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated" }));
    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).rejects.toBeInstanceOf(InviteAfterCreateError);
  });

  it("calls invalid-token handling once and rethrows", async () => {
    const api = new FakeChatActionsApi();
    api.createError = new InvalidTokenError();
    const onInvalidToken = jest.fn();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated", onInvalidToken }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });

  it("does not fail creation when refresh is offline", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "offline" }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
  });

  it("reports refreshed true when chat refresh is unchanged", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "unchanged" }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
  });

  it("passes NetworkError unchanged on invite", async () => {
    const api = new FakeChatActionsApi();
    const networkError = new Error("network");
    api.inviteError = networkError;
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated" }));
    await expect(actions.invite(42, "AbCd1234")).rejects.toBe(networkError);
  });

  it("refreshes chats after a successful invite", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated" }));

    await expect(actions.invite(42, " AbCd1234 ")).resolves.toBe(true);
    expect(api.inviteCalls).toEqual([{ chatId: 42, hash: "AbCd1234" }]);
  });

  it("validates join and reject ids before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated" }));
    await expect(actions.joinChat(-1)).rejects.toThrow();
    await expect(actions.rejectInvite(1.5)).rejects.toThrow();
    expect(api.joinCalls).toHaveLength(0);
    expect(api.rejectCalls).toHaveLength(0);
  });

  it("refreshes once after join or reject 458 and rethrows", async () => {
    const api = new FakeChatActionsApi();
    api.joinError = new ChatActionRejectedError();
    api.rejectError = new ChatActionRejectedError();
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));
    await expect(actions.joinChat(42)).rejects.toBe(api.joinError);
    await expect(actions.rejectInvite(43)).rejects.toBe(api.rejectError);
    expect(refreshChats).toHaveBeenCalledTimes(2);
  });

  it("calls invalid-token handling and rethrows for join", async () => {
    const api = new FakeChatActionsApi();
    api.joinError = new InvalidTokenError();
    const onInvalidToken = jest.fn();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "updated", onInvalidToken }));
    await expect(actions.joinChat(42)).rejects.toBe(api.joinError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });
});

describe("ChatActions with strict chats", () => {
  const strictGroupName = buildChatName("Test", { kind: "group", moderation: false });

  it("sends the header name and enqueues joined once when strict creation is on", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, {
        strictCreation: () => true,
        readChatName: async () => strictGroupName,
        enqueueJoined,
      }),
    );

    await expect(
      actions.createGroup({ name: " Test ", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([
      { name: strictGroupName, isPublic: false, directChat: false },
    ]);
    expect(enqueueJoined).toHaveBeenCalledTimes(1);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it("sends the plain name and skips the header check when the flag is off", async () => {
    const api = new FakeChatActionsApi();
    const readChatName = jest.fn().mockResolvedValue(null);
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(deps(api, { readChatName, enqueueJoined }));

    await expect(
      actions.createGroup({ name: " Test ", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([
      { name: "Test", isPublic: false, directChat: false },
    ]);
    expect(readChatName).not.toHaveBeenCalled();
    expect(enqueueJoined).not.toHaveBeenCalled();
    expect(api.deleteCalls).toEqual([]);
  });

  it("deletes the chat and reports StrictHeaderLostError when the server changed the name", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(
      deps(api, {
        strictCreation: () => true,
        readChatName: async () => "Test",
      }),
    );

    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
  });

  it("ignores a failing delete while reporting the lost header", async () => {
    const api = new FakeChatActionsApi();
    api.deleteError = new Error("delete failed");
    const actions = new ChatActions(
      deps(api, {
        strictCreation: () => true,
        readChatName: async () => "Test",
      }),
    );

    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
  });

  it("skips the header check when the refresh was offline", async () => {
    const api = new FakeChatActionsApi();
    const readChatName = jest.fn().mockResolvedValue(null);
    const actions = new ChatActions(
      deps(api, {
        refreshChats: async () => "offline",
        strictCreation: () => true,
        readChatName,
      }),
    );

    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
    expect(readChatName).not.toHaveBeenCalled();
    expect(api.deleteCalls).toEqual([]);
  });

  it("does not fail creation when enqueueing joined fails", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(
      deps(api, {
        strictCreation: () => true,
        readChatName: async () => strictGroupName,
        enqueueJoined: async () => {
          throw new Error("outbox full");
        },
      }),
    );

    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.deleteCalls).toEqual([]);
  });

  it("orders a strict direct chat as create, check, joined, invite", async () => {
    const api = new FakeChatActionsApi();
    const order: string[] = [];
    const directName = buildChatName("Luka – Jana", { kind: "direct", moderation: false });
    const createChat = api.createChat.bind(api);
    api.createChat = async (name, isPublic, directChat) => {
      order.push("create");
      return createChat(name, isPublic, directChat);
    };
    const invite = api.invite.bind(api);
    api.invite = async (chatId, hash) => {
      order.push("invite");
      return invite(chatId, hash);
    };
    const actions = new ChatActions(
      deps(api, {
        strictCreation: () => true,
        readChatName: async () => {
          order.push("check");
          return directName;
        },
        enqueueJoined: async () => {
          order.push("joined");
        },
      }),
    );

    await expect(
      actions.createDirectChat({ name: "Luka – Jana", inviteeHash: "AbCd1234" }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(order).toEqual(["create", "check", "joined", "invite"]);
    expect(api.createCalls[0]).toEqual({
      name: directName,
      isPublic: false,
      directChat: true,
    });
  });

  it("enqueues joined after joining a strict chat", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, {
        isStrict: async () => true,
        enqueueJoined,
      }),
    );

    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: true });
    expect(enqueueJoined).toHaveBeenCalledTimes(1);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it("does not enqueue joined after joining a foreign chat", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, {
        isStrict: async () => false,
        enqueueJoined,
      }),
    );

    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: true });
    expect(enqueueJoined).not.toHaveBeenCalled();
  });

  it("does not enqueue joined when the join refresh was offline", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, {
        refreshChats: async () => "offline",
        isStrict: async () => true,
        enqueueJoined,
      }),
    );

    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: false });
    expect(enqueueJoined).not.toHaveBeenCalled();
  });

  it("does not fail a join when the strict check fails", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, {
        isStrict: async () => {
          throw new Error("storage closed");
        },
        enqueueJoined,
      }),
    );

    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: true });
    expect(enqueueJoined).not.toHaveBeenCalled();
  });

  describe("leaveChat", () => {
    it("posts the left event before leaving a strict chat", async () => {
      const api = new FakeChatActionsApi();
      const refreshChats = jest.fn().mockResolvedValue("updated");
      const actions = new ChatActions(
        deps(api, { isStrict: async () => true, refreshChats }),
      );

      await expect(actions.leaveChat(42)).resolves.toEqual({ refreshed: true });
      expect(api.order).toEqual(["post", "leave"]);
      expect(api.leaveCalls).toEqual([42]);
      expect(api.postTextCalls).toHaveLength(1);
      expect(api.postTextCalls[0].chatId).toBe(42);
      const decoded = decodeText(api.postTextCalls[0].text);
      expect(decoded.ok && decoded.event.type).toBe("left");
      expect(decoded.ok && decoded.event.id).toBe("event-left-0001");
      expect(refreshChats).toHaveBeenCalledTimes(1);
    });

    it("aborts without leaving when posting the left event fails", async () => {
      const api = new FakeChatActionsApi();
      api.postTextError = new Error("offline");
      const refreshChats = jest.fn().mockResolvedValue("updated");
      const actions = new ChatActions(
        deps(api, { isStrict: async () => true, refreshChats }),
      );

      await expect(actions.leaveChat(42)).rejects.toThrow("offline");
      expect(api.leaveCalls).toEqual([]);
      expect(refreshChats).not.toHaveBeenCalled();
    });

    it("refuses to leave a strict chat while the outbox still has rows", async () => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(
        deps(api, { isStrict: async () => true, hasOutboxRows: async () => true }),
      );

      await expect(actions.leaveChat(42)).rejects.toBeInstanceOf(PendingOutboxError);
      expect(api.postTextCalls).toEqual([]);
      expect(api.leaveCalls).toEqual([]);
    });

    it("leaves a foreign chat without posting anything", async () => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(deps(api, { isStrict: async () => false }));

      await expect(actions.leaveChat(42)).resolves.toEqual({ refreshed: true });
      expect(api.postTextCalls).toEqual([]);
      expect(api.leaveCalls).toEqual([42]);
    });

    it("rethrows a failing leave after the left event was posted", async () => {
      const api = new FakeChatActionsApi();
      api.leaveError = new Error("461");
      const refreshChats = jest.fn().mockResolvedValue("updated");
      const actions = new ChatActions(
        deps(api, { isStrict: async () => true, refreshChats }),
      );

      await expect(actions.leaveChat(42)).rejects.toThrow("461");
      expect(api.order).toEqual(["post", "leave"]);
      expect(refreshChats).not.toHaveBeenCalled();
    });

    it("reports an invalid token and still rethrows", async () => {
      const api = new FakeChatActionsApi();
      api.leaveError = new InvalidTokenError();
      const onInvalidToken = jest.fn();
      const actions = new ChatActions(deps(api, { onInvalidToken }));

      await expect(actions.leaveChat(42)).rejects.toBeInstanceOf(InvalidTokenError);
      expect(onInvalidToken).toHaveBeenCalledTimes(1);
    });
  });

  describe("upgradeChat", () => {
    it("posts exactly one chat.upgrade event and never touches the outbox", async () => {
      const api = new FakeChatActionsApi();
      const hasOutboxRows = jest.fn().mockResolvedValue(false);
      const actions = new ChatActions(
        deps(api, { readChat: async () => upgradableChat(), hasOutboxRows }),
      );

      await expect(
        actions.upgradeChat(42, { moderation: true }),
      ).resolves.toBeUndefined();

      expect(api.postTextCalls).toHaveLength(1);
      expect(api.postTextCalls[0].chatId).toBe(42);
      const decoded = decodeText(api.postTextCalls[0].text);
      expect(decoded.ok && decoded.event.type).toBe("chat.upgrade");
      expect(decoded.ok && decoded.event.id).toBe("event-left-0001");
      expect(decoded.ok && decoded.event.payload).toEqual({
        kind: "group",
        moderation: true,
      });
      expect(hasOutboxRows).toHaveBeenCalledWith(42);
      expect(actions.isUpgrading(42)).toBe(false);
    });

    it("forces kind direct and moderation false in a direct chat", async () => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(
        deps(api, { readChat: async () => upgradableChat({ directchat: true }) }),
      );

      await actions.upgradeChat(42, { moderation: true });

      const decoded = decodeText(api.postTextCalls[0].text);
      expect(decoded.ok && decoded.event.payload).toEqual({
        kind: "direct",
        moderation: false,
      });
    });

    it.each([
      ["main_chat", upgradableChat({ id: 0 })],
      ["not_owner", upgradableChat({ role: "member" })],
      ["not_active", upgradableChat({ joined: false })],
      ["already_strict", upgradableChat({ name: strictGroupName })],
    ])("refuses with %s and posts nothing", async (reason, chat) => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(deps(api, { readChat: async () => chat }));

      const error = await actions.upgradeChat(42, { moderation: false }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(UpgradeNotAllowedError);
      expect((error as UpgradeNotAllowedError).reason).toBe(reason);
      expect(api.postTextCalls).toEqual([]);
      expect(actions.isUpgrading(42)).toBe(false);
    });

    it("refuses an unknown chat as not_active", async () => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(deps(api, { readChat: async () => null }));

      await expect(
        actions.upgradeChat(42, { moderation: false }),
      ).rejects.toBeInstanceOf(UpgradeNotAllowedError);
      expect(api.postTextCalls).toEqual([]);
    });

    it("refuses while the outbox still has rows", async () => {
      const api = new FakeChatActionsApi();
      const actions = new ChatActions(
        deps(api, {
          readChat: async () => upgradableChat(),
          hasOutboxRows: async () => true,
        }),
      );

      await expect(
        actions.upgradeChat(42, { moderation: false }),
      ).rejects.toBeInstanceOf(PendingOutboxError);
      expect(api.postTextCalls).toEqual([]);
    });

    it("leaves the chat unchanged and clears the flag when the post fails", async () => {
      const api = new FakeChatActionsApi();
      api.postTextError = new Error("offline");
      const actions = new ChatActions(
        deps(api, { readChat: async () => upgradableChat() }),
      );

      await expect(
        actions.upgradeChat(42, { moderation: false }),
      ).rejects.toThrow("offline");
      expect(api.postTextCalls).toHaveLength(1);
      expect(actions.isUpgrading(42)).toBe(false);
    });

    it("reports the flag while the post is in flight", async () => {
      const api = new FakeChatActionsApi();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      api.postText = async (chatId, text) => {
        api.postTextCalls.push({ chatId, text });
        await gate;
      };
      const actions = new ChatActions(
        deps(api, { readChat: async () => upgradableChat() }),
      );

      const pending = actions.upgradeChat(42, { moderation: false });
      // The call awaits readChat and hasOutboxRows before it posts, so one microtask is not
      // enough to reach the in-flight state.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(actions.isUpgrading(42)).toBe(true);
      release();
      await pending;
      expect(actions.isUpgrading(42)).toBe(false);
    });

    it("reports an invalid token and still rethrows", async () => {
      const api = new FakeChatActionsApi();
      api.postTextError = new InvalidTokenError();
      const onInvalidToken = jest.fn();
      const actions = new ChatActions(
        deps(api, { readChat: async () => upgradableChat(), onInvalidToken }),
      );

      await expect(
        actions.upgradeChat(42, { moderation: false }),
      ).rejects.toBeInstanceOf(InvalidTokenError);
      expect(onInvalidToken).toHaveBeenCalledTimes(1);
      expect(actions.isUpgrading(42)).toBe(false);
    });

    it("validates the chat id before reading anything", async () => {
      const api = new FakeChatActionsApi();
      const readChat = jest.fn();
      const actions = new ChatActions(deps(api, { readChat }));

      await expect(
        actions.upgradeChat(-1, { moderation: false }),
      ).rejects.toThrow();
      expect(readChat).not.toHaveBeenCalled();
      expect(api.postTextCalls).toEqual([]);
    });
  });
});
