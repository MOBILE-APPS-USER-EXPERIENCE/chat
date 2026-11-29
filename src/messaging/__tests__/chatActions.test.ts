/** @jest-environment node */

import {
  ChatActions,
  InviteAfterCreateError,
} from "../chatActions";
import type { ChatActionsApi } from "../ports";
import { ChatActionRejectedError, InvalidTokenError } from "../errors";

class FakeChatActionsApi implements ChatActionsApi {
  chatId = 42;
  createCalls: { name: string; isPublic: boolean; directChat: boolean }[] = [];
  inviteCalls: { chatId: number; hash: string }[] = [];
  createError: unknown;
  inviteError: unknown;
  joinError: unknown;
  rejectError: unknown;
  joinCalls: number[] = [];
  rejectCalls: number[] = [];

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
  leaveError: unknown;
  deleteError: unknown;
  calls: string[] = [];
  async leaveChat(chatId: number) {
    this.calls.push(`leave:${chatId}`);
    if (this.leaveError !== undefined) throw this.leaveError;
  }
  async deleteChat(chatId: number) {
    this.calls.push(`delete:${chatId}`);
    if (this.deleteError !== undefined) throw this.deleteError;
  }
}

const noRemove = async () => undefined;

describe("ChatActions", () => {
  it("creates a trimmed private or public group and refreshes chats", async () => {
    const api = new FakeChatActionsApi();
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions({ api, refreshChats, removeChatLocally: noRemove });

    await expect(
      actions.createGroup({ name: "  Test  ", isPublic: false }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
    expect(api.createCalls).toEqual([
      { name: "Test", isPublic: false, directChat: false },
    ]);
  });

  it("validates names and hashes before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
    });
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
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats,
    });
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
    const actions = new ChatActions({ api, refreshChats, removeChatLocally: noRemove });

    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
    expect(refreshChats).toHaveBeenCalledTimes(2);
  });

  it("refresh called once on invite failure", async () => {
    const api = new FakeChatActionsApi();
    api.inviteError = new Error("invite failed");
    const refreshChats = jest.fn().mockResolvedValue("updated");
    const actions = new ChatActions({ api, refreshChats, removeChatLocally: noRemove });

    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).rejects.toBeInstanceOf(InviteAfterCreateError);
    expect(refreshChats).toHaveBeenCalledTimes(1);
  });

  it("wraps invite failure after creation and remains retryable", async () => {
    const api = new FakeChatActionsApi();
    api.inviteError = new Error("unknown");
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
    });
    await expect(
      actions.createDirectChat({ name: "Test", inviteeHash: "AbCd1234" }),
    ).rejects.toBeInstanceOf(InviteAfterCreateError);
  });

  it("calls invalid-token handling once and rethrows", async () => {
    const api = new FakeChatActionsApi();
    api.createError = new InvalidTokenError();
    const onInvalidToken = jest.fn();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
      onInvalidToken,
    });
    await expect(
      actions.createGroup({ name: "Test", isPublic: false }),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });

  it("does not fail creation when refresh is offline", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "offline",
    });
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: false });
  });

  it("reports refreshed true when chat refresh is unchanged", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "unchanged",
    });
    await expect(
      actions.createGroup({ name: "Test", isPublic: true }),
    ).resolves.toEqual({ chatId: 42, refreshed: true });
  });

  it("passes NetworkError unchanged on invite", async () => {
    const api = new FakeChatActionsApi();
    const networkError = new Error("network");
    api.inviteError = networkError;
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
    });
    await expect(actions.invite(42, "AbCd1234")).rejects.toBe(networkError);
  });

  it("refreshes chats after a successful invite", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
    });

    await expect(actions.invite(42, " AbCd1234 ")).resolves.toBe(true);
    expect(api.inviteCalls).toEqual([{ chatId: 42, hash: "AbCd1234" }]);
  });

  it("validates join and reject ids before requests", async () => {
    const api = new FakeChatActionsApi();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
    });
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
    const actions = new ChatActions({ api, refreshChats, removeChatLocally: noRemove });
    await expect(actions.joinChat(42)).rejects.toBe(api.joinError);
    await expect(actions.rejectInvite(43)).rejects.toBe(api.rejectError);
    expect(refreshChats).toHaveBeenCalledTimes(2);
  });

  it("calls invalid-token handling and rethrows for join", async () => {
    const api = new FakeChatActionsApi();
    api.joinError = new InvalidTokenError();
    const onInvalidToken = jest.fn();
    const actions = new ChatActions({
      api,
      removeChatLocally: noRemove,
      refreshChats: async () => "updated",
      onInvalidToken,
    });
    await expect(actions.joinChat(42)).rejects.toBe(api.joinError);
    expect(onInvalidToken).toHaveBeenCalledTimes(1);
  });

  describe("leaveChat / deleteChat", () => {
    function setup() {
      const api = new FakeChatActionsApi();
      const removeChatLocally = jest.fn(async (chatId: number) => {
        api.calls.push(`remove:${chatId}`);
      });
      const refreshChats = jest.fn().mockResolvedValue("updated");
      const onInvalidToken = jest.fn();
      const actions = new ChatActions({ api, refreshChats, removeChatLocally, onInvalidToken });
      return { api, actions, removeChatLocally, refreshChats, onInvalidToken };
    }

    it("calls the server first, then removes the chat locally and refreshes", async () => {
      const { api, actions, refreshChats } = setup();
      await expect(actions.leaveChat(7)).resolves.toEqual({ refreshed: true });
      await expect(actions.deleteChat(8)).resolves.toEqual({ refreshed: true });
      expect(api.calls).toEqual(["leave:7", "remove:7", "delete:8", "remove:8"]);
      expect(refreshChats).toHaveBeenCalledTimes(2);
    });

    it("removes nothing locally when the server refuses", async () => {
      const { api, actions, removeChatLocally } = setup();
      api.leaveError = new Error("461");
      api.deleteError = new Error("460");
      await expect(actions.leaveChat(7)).rejects.toBe(api.leaveError);
      await expect(actions.deleteChat(7)).rejects.toBe(api.deleteError);
      expect(removeChatLocally).not.toHaveBeenCalled();
    });

    it("hands an invalid token to the existing handling", async () => {
      const { api, actions, onInvalidToken, removeChatLocally } = setup();
      api.leaveError = new InvalidTokenError();
      await expect(actions.leaveChat(7)).rejects.toBe(api.leaveError);
      expect(onInvalidToken).toHaveBeenCalledTimes(1);
      expect(removeChatLocally).not.toHaveBeenCalled();
    });

    it("refuses the main chat and invalid ids without calling the server", async () => {
      const { api, actions } = setup();
      await expect(actions.leaveChat(0)).rejects.toThrow("Ungültige Chat-ID.");
      await expect(actions.deleteChat(-1)).rejects.toThrow("Ungültige Chat-ID.");
      expect(api.calls).toEqual([]);
    });
  });
});
