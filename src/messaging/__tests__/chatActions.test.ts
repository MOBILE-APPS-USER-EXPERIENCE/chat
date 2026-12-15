/** @jest-environment node */

import { buildChatName, decodeText } from "../../envelope";
import {
  ChatActions,
  InviteAfterCreateError,
  type ChatActionsDeps,
} from "../chatActions";
import {
  ChatActionRejectedError,
  InvalidTokenError,
  PendingOutboxError,
  StrictHeaderLostError,
} from "../errors";
import type { ChatActionsApi } from "../ports";

class FakeChatActionsApi implements ChatActionsApi {
  chatId = 42;
  createCalls: { name: string; isPublic: boolean; directChat: boolean }[] = [];
  inviteCalls: { chatId: number; hash: string }[] = [];
  deleteCalls: number[] = [];
  joinCalls: number[] = [];
  rejectCalls: number[] = [];
  leaveCalls: number[] = [];
  postTextCalls: { chatId: number; text: string }[] = [];
  createError: unknown;
  inviteError: unknown;
  joinError: unknown;
  rejectError: unknown;
  deleteError: unknown;
  leaveError: unknown;
  postTextError: unknown;
  /** Records the order of the two calls that matter for leaving a chat. */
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

/** By default the stored name is the name that was sent, i.e. the header survived. */
function deps(
  api: FakeChatActionsApi,
  overrides: Partial<Omit<ChatActionsDeps, "api">> = {},
): ChatActionsDeps {
  return {
    api,
    refreshChats: async () => "updated",
    readChatName: async () => api.createCalls[api.createCalls.length - 1]?.name ?? null,
    enqueueJoined: async () => undefined,
    hasOutboxRows: async () => false,
    newId: () => "event-left-0001",
    ...overrides,
  };
}

const group = (name: string, moderation = false) =>
  buildChatName({ kind: "group", moderation, name });

describe("ChatActions creation", () => {
  it("publishes a post only after its verified header, joined event and confirmed body", async () => {
    const api = new FakeChatActionsApi();
    const order: string[] = [];
    const create = api.createChat.bind(api);
    api.createChat = async (...args) => { order.push("create"); return create(...args); };
    const actions = new ChatActions(deps(api, {
      readChatName: async () => { order.push("check"); return api.createCalls[0].name; },
      enqueueJoined: async () => { order.push("joined"); },
    }));
    await actions.createForumPost(8, "Titel", "Text", {
      requireForum: async () => { order.push("forum"); },
      sendBody: async () => { order.push("body"); },
      publish: async () => { order.push("publish"); },
    });
    expect(order).toEqual(["forum", "create", "check", "joined", "body", "forum", "publish"]);
    expect(api.createCalls[0]).toEqual({
      name: buildChatName({ kind: "forum-post", moderation: false, name: "Titel" }),
      isPublic: true,
      directChat: false,
    });
  });

  it("leaves an invisible orphan when body delivery fails", async () => {
    const api = new FakeChatActionsApi();
    const publish = jest.fn();
    const actions = new ChatActions(deps(api));
    await expect(actions.createForumPost(8, "Titel", "Text", {
      requireForum: async () => undefined,
      sendBody: async () => { throw new Error("offline"); },
      publish,
    })).rejects.toThrow("offline");
    expect(api.createCalls).toHaveLength(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it("does not enqueue anything when the post header was lost or the snapshot is offline", async () => {
    const api = new FakeChatActionsApi();
    const sendBody = jest.fn();
    const publish = jest.fn();
    const callbacks = { requireForum: async () => undefined, sendBody, publish };
    const changed = new ChatActions(deps(api, { readChatName: async () => null }));
    await expect(changed.createForumPost(8, "Titel", "Text", callbacks)).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
    const offline = new ChatActions(deps(api, { refreshChats: async () => "offline" }));
    await expect(offline.createForumPost(8, "Titel", "Text", callbacks)).rejects.toThrow("Server");
    expect(sendBody).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("joins a post before queueing its joined event", async () => {
    const api = new FakeChatActionsApi();
    const order: string[] = [];
    api.joinChat = async () => { order.push("join"); };
    const actions = new ChatActions(deps(api, {
      refreshChats: async () => { order.push("refresh"); return "updated"; },
      enqueueJoined: async () => { order.push("joined"); },
    }));
    await actions.joinForumPost(42);
    expect(order).toEqual(["join", "refresh", "joined"]);
  });

  it("retries a joined event without joining the server chat again", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(deps(api, { enqueueJoined }));
    await actions.joinForumPost(42, true);
    expect(api.joinCalls).toEqual([]);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it.each([false, true])("creates a public forum with moderation %s", async (moderation) => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(deps(api, { enqueueJoined }));
    await expect(actions.createForum(" Forum ", moderation)).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([{
      name: buildChatName({ kind: "forum", moderation, name: "Forum" }),
      isPublic: true,
      directChat: false,
    }]);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it("deletes a forum whose stored header was changed", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn();
    const actions = new ChatActions(deps(api, { readChatName: async () => null, enqueueJoined }));
    await expect(actions.createForum("Forum", false)).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
    expect(enqueueJoined).not.toHaveBeenCalled();
  });

  it("creates a trimmed group with a header name and enqueues joined once", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(deps(api, { enqueueJoined }));

    await expect(
      actions.createGroup({ name: "  Test  ", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([
      { name: group("Test"), isPublic: false, directChat: false },
    ]);
    expect(enqueueJoined).toHaveBeenCalledTimes(1);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it("writes the kind and the moderation flag into the header", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api));
    await actions.createGroup({
      name: "Mathe 2 · Blatt 1",
      isPublic: true,
      kind: "study-room",
      moderation: true,
    });
    expect(api.createCalls[0].name).toBe(
      buildChatName({ kind: "study-room", moderation: true, name: "Mathe 2 · Blatt 1" }),
    );
    expect(api.createCalls[0].isPublic).toBe(true);
  });

  it("validates names and hashes before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api));
    await expect(actions.createGroup({ name: " A ", isPublic: false })).rejects.toThrow();
    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: " " }),
    ).rejects.toThrow();
    expect(api.createCalls).toHaveLength(0);
  });

  it("creates a direct chat, then invites; order is create, check, joined, invite", async () => {
    const api = new FakeChatActionsApi();
    const order: string[] = [];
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
        readChatName: async () => {
          order.push("check");
          return api.createCalls[0].name;
        },
        enqueueJoined: async () => {
          order.push("joined");
        },
      }),
    );

    await expect(
      actions.createDirectChat({ name: " Luka – Jana ", inviteeHash: "AbCd1234" }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(order).toEqual(["create", "check", "joined", "invite"]);
    expect(api.createCalls[0]).toEqual({
      name: buildChatName({ kind: "direct", moderation: false, name: "Luka – Jana" }),
      isPublic: false,
      directChat: true,
    });
    expect(api.inviteCalls).toEqual([{ chatId: 42, hash: "AbCd1234" }]);
  });

  it("refreshes twice on a direct chat and reports the last refresh", async () => {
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

  it("wraps an invite failure after creation and refreshes once", async () => {
    const api = new FakeChatActionsApi();
    api.inviteError = new Error("invite failed");
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));
    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).rejects.toBeInstanceOf(InviteAfterCreateError);
    expect(refreshChats).toHaveBeenCalledTimes(1);
  });

  it("calls invalid-token handling once and rethrows", async () => {
    const api = new FakeChatActionsApi();
    api.createError = new InvalidTokenError();
    const onInvalidToken = jest.fn();
    const actions = new ChatActions(deps(api, { onInvalidToken }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });

  it("does not fail creation when the refresh is offline, and skips the header check", async () => {
    const api = new FakeChatActionsApi();
    const readChatName = jest.fn().mockResolvedValue(null);
    const actions = new ChatActions(
      deps(api, { refreshChats: async () => "offline", readChatName }),
    );
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
    expect(readChatName).not.toHaveBeenCalled();
    expect(api.deleteCalls).toEqual([]);
  });

  it("reports refreshed true when the chat refresh is unchanged", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { refreshChats: async () => "unchanged" }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
  });

  it("deletes the chat and reports StrictHeaderLostError when the server changed the name", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { readChatName: async () => "Test" }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
  });

  it("treats a chat that is not stored (header dropped by the sync) as a lost header", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { readChatName: async () => null }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
  });

  it("ignores a failing delete while reporting the lost header", async () => {
    const api = new FakeChatActionsApi();
    api.deleteError = new Error("delete failed");
    const actions = new ChatActions(deps(api, { readChatName: async () => "Test" }));
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(StrictHeaderLostError);
    expect(api.deleteCalls).toEqual([42]);
  });

  it("does not fail creation when enqueueing joined fails", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(
      deps(api, {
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
});

describe("ChatActions invite, join and reject", () => {
  it("passes a network error unchanged on invite", async () => {
    const api = new FakeChatActionsApi();
    const networkError = new Error("network");
    api.inviteError = networkError;
    const actions = new ChatActions(deps(api));
    await expect(actions.invite(42, "AbCd1234")).rejects.toBe(networkError);
  });

  it("refreshes chats after a successful invite", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api));
    await expect(actions.invite(42, " AbCd1234 ")).resolves.toBe(true);
    expect(api.inviteCalls).toEqual([{ chatId: 42, hash: "AbCd1234" }]);
  });

  it("validates join and reject ids before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api));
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
    const actions = new ChatActions(deps(api, { onInvalidToken }));
    await expect(actions.joinChat(42)).rejects.toBe(api.joinError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });

  it("enqueues joined after joining", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(deps(api, { enqueueJoined }));
    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: true });
    expect(enqueueJoined).toHaveBeenCalledTimes(1);
    expect(enqueueJoined).toHaveBeenCalledWith(42);
  });

  it("does not enqueue joined when the join refresh was offline", async () => {
    const api = new FakeChatActionsApi();
    const enqueueJoined = jest.fn().mockResolvedValue(undefined);
    const actions = new ChatActions(
      deps(api, { refreshChats: async () => "offline", enqueueJoined }),
    );
    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: false });
    expect(enqueueJoined).not.toHaveBeenCalled();
  });

  it("does not fail a join when enqueueing joined fails", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(
      deps(api, {
        enqueueJoined: async () => {
          throw new Error("unknown chat");
        },
      }),
    );
    await expect(actions.joinChat(42)).resolves.toEqual({ refreshed: true });
  });
});

describe("ChatActions.leaveChat", () => {
  it("posts the left event before leaving", async () => {
    const api = new FakeChatActionsApi();
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));

    await expect(actions.leaveChat(42)).resolves.toEqual({ refreshed: true });
    expect(api.order).toEqual(["post", "leave"]);
    expect(api.leaveCalls).toEqual([42]);
    const decoded = decodeText(api.postTextCalls[0].text);
    expect(decoded.ok && decoded.event.type).toBe("left");
    expect(decoded.ok && decoded.event.id).toBe("event-left-0001");
    expect(refreshChats).toHaveBeenCalledTimes(1);
  });

  it("aborts without leaving when posting the left event fails", async () => {
    const api = new FakeChatActionsApi();
    api.postTextError = new Error("offline");
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));
    await expect(actions.leaveChat(42)).rejects.toThrow("offline");
    expect(api.leaveCalls).toEqual([]);
    expect(refreshChats).not.toHaveBeenCalled();
  });

  it("refuses to leave while the outbox still has rows", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions(deps(api, { hasOutboxRows: async () => true }));
    await expect(actions.leaveChat(42)).rejects.toBeInstanceOf(PendingOutboxError);
    expect(api.postTextCalls).toEqual([]);
    expect(api.leaveCalls).toEqual([]);
  });

  it("rethrows a failing leave after the left event was posted", async () => {
    const api = new FakeChatActionsApi();
    api.leaveError = new Error("461");
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions(deps(api, { refreshChats }));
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
