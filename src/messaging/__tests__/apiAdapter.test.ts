/** @jest-environment node */

import {
  ApiError,
  INVALID_RESPONSE_MESSAGE,
  NetworkError,
} from "../../api/apiClient";
import { createChat, deleteChat, getChats, joinChat, leaveChat } from "../../api/chatService";
import { invite, rejectInvite } from "../../api/inviteService";
import { getMessages, postMessage } from "../../api/messageService";
import type { Chat, Message, User } from "../../api/types";
import { getProfiles } from "../../api/userService";
import {
  createChatActionsApi,
  createSyncApi,
  isNetworkError,
} from "../apiAdapter";
import {
  AccessDeniedError,
  ChatNotFoundError,
  InvalidServerDataError,
  InvalidTokenError,
  ChatActionRejectedError,
  PollCancelledError,
} from "../errors";
import { RequestGate } from "../requestGate";
import type { SyncApi } from "../ports";

jest.mock("../../api/chatService");
jest.mock("../../api/messageService");
jest.mock("../../api/userService");
jest.mock("../../api/inviteService");
jest.mock("../../api/chatService");

const chatsMock = jest.mocked(getChats);
const createChatMock = jest.mocked(createChat);
const deleteChatMock = jest.mocked(deleteChat);
const inviteMock = jest.mocked(invite);
const joinChatMock = jest.mocked(joinChat);
const leaveChatMock = jest.mocked(leaveChat);
const rejectInviteMock = jest.mocked(rejectInvite);
const profilesMock = jest.mocked(getProfiles);
const messagesMock = jest.mocked(getMessages);
const postMessageMock = jest.mocked(postMessage);

const user: User = {
  hash: "h1",
  nickname: "Luka",
  fullname: "Luka",
  userid: "LUWEIT01",
};
const chat: Chat = {
  chatid: 1,
  chatname: "refactor",
  visibility: "private",
  role: "owner",
  joined: true,
  directchat: false,
  owner: user,
  participants: [user],
  invited: [],
};
const message: Message = {
  id: 1,
  userid: "LUWEIT01",
  time: "2026-10-26_13-29-49",
  chatid: 1,
  important: false,
  text: "hi",
  photoid: null,
  fileid: null,
  usernick: "Luka",
  userhash: "h1",
  userfullname: "Luka",
};

beforeEach(() => {
  jest.resetAllMocks();
  chatsMock.mockResolvedValue([chat]);
  profilesMock.mockResolvedValue([user]);
  messagesMock.mockResolvedValue([message]);
  postMessageMock.mockResolvedValue(undefined);
  createChatMock.mockResolvedValue(42);
  deleteChatMock.mockResolvedValue(undefined);
  inviteMock.mockResolvedValue(undefined);
  joinChatMock.mockResolvedValue(undefined);
  leaveChatMock.mockResolvedValue(undefined);
  rejectInviteMock.mockResolvedValue(undefined);
});

type Method = "getChats" | "getProfiles" | "getMessages";
const methods: Method[] = ["getChats", "getProfiles", "getMessages"];
const failWith = (method: Method, error: Error) => {
  if (method === "getChats") chatsMock.mockRejectedValue(error);
  else if (method === "getProfiles") profilesMock.mockRejectedValue(error);
  else messagesMock.mockRejectedValue(error);
};
const invoke = (api: SyncApi, method: Method): Promise<unknown> =>
  method === "getChats"
    ? api.getChats()
    : method === "getProfiles"
      ? api.getProfiles()
      : api.getMessages(3, 7);

describe("createSyncApi", () => {
  it("does not start a queued message read after its owner closes", async () => {
    let time = 0;
    let current = true;
    const gate = new RequestGate({
      now: () => time,
      sleep: async (milliseconds) => { time += milliseconds; current = false; },
    });
    const api = createSyncApi(undefined, gate);
    await api.getChats();
    await expect(api.getMessages(3, 0, () => current)).rejects.toBeInstanceOf(PollCancelledError);
    expect(messagesMock).not.toHaveBeenCalled();
  });

  it("passes useAdminKey false in all three calls", async () => {
    const api = createSyncApi();
    await api.getChats();
    await api.getProfiles();
    await api.getMessages(3, 7);
    expect(chatsMock).toHaveBeenCalledWith(false);
    expect(profilesMock).toHaveBeenCalledWith(false);
    expect(messagesMock).toHaveBeenCalledWith({
      fromid: 7,
      chatid: 3,
      useAdminKey: false,
    });
  });

  it("returns mapped domain data with lowercase userids", async () => {
    const api = createSyncApi();
    expect(await api.getChats()).toEqual([
      {
        id: 1,
        name: "refactor",
        visibility: "private",
        directchat: false,
        role: "owner",
        joined: true,
        ownerUserid: "luweit01",
        members: [{ userid: "luweit01", role: "owner" }],
      },
    ]);
    expect(await api.getProfiles()).toEqual([
      { userid: "luweit01", hash: "h1", nickname: "Luka", fullname: "Luka" },
    ]);
    expect(await api.getMessages(1, 0)).toMatchObject([
      {
        id: 1,
        userid: "luweit01",
        text: "hi",
        serverTime: "2026-10-26_13-29-49",
      },
    ]);
  });

  it.each(methods)(
    "maps ApiError 456 from %s to InvalidTokenError without the server text",
    async (method) => {
      failWith(method, new ApiError(456, "secret server text"));
      const error = await invoke(createSyncApi(), method).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(InvalidTokenError);
      expect((error as Error).message).not.toContain("secret");
    },
  );

  it.each(methods)(
    "maps an invalid-response 403 from %s to AccessDeniedError",
    async (method) => {
      failWith(method, new ApiError(403, INVALID_RESPONSE_MESSAGE));
      await expect(invoke(createSyncApi(), method)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    },
  );

  it("passes other 403 responses through unchanged", async () => {
    const error = new ApiError(403, "Missing parameter");
    chatsMock.mockRejectedValue(error);
    await expect(createSyncApi().getChats()).rejects.toBe(error);
  });

  it("maps ApiError 458 to ChatNotFoundError for getMessages only", async () => {
    failWith("getMessages", new ApiError(458, "Invalid chatid: 3"));
    await expect(createSyncApi().getMessages(3, 0)).rejects.toBeInstanceOf(
      ChatNotFoundError,
    );

    const chatsError = new ApiError(458, "x");
    chatsMock.mockRejectedValue(chatsError);
    await expect(createSyncApi().getChats()).rejects.toBe(chatsError);
    const profilesError = new ApiError(458, "x");
    profilesMock.mockRejectedValue(profilesError);
    await expect(createSyncApi().getProfiles()).rejects.toBe(profilesError);
  });

  it.each(methods)(
    "passes NetworkError and other ApiErrors from %s through unchanged",
    async (method) => {
      const network = new NetworkError();
      failWith(method, network);
      await expect(invoke(createSyncApi(), method)).rejects.toBe(network);
      const other = new ApiError(500, "server broke");
      failWith(method, other);
      await expect(invoke(createSyncApi(), method)).rejects.toBe(other);
    },
  );

  it("recognizes NetworkError with isNetworkError", () => {
    expect(isNetworkError(new NetworkError())).toBe(true);
    expect(isNetworkError(new Error("x"))).toBe(false);
    expect(isNetworkError(new ApiError(456, "x"))).toBe(false);
  });

  it("rejects an invalid chats payload with InvalidServerDataError", async () => {
    chatsMock.mockResolvedValue([
      chat,
      { chatname: "no id" } as unknown as Chat,
    ]);
    await expect(createSyncApi().getChats()).rejects.toBeInstanceOf(
      InvalidServerDataError,
    );
    chatsMock.mockResolvedValue(undefined as unknown as Chat[]);
    await expect(createSyncApi().getChats()).rejects.toBeInstanceOf(
      InvalidServerDataError,
    );
  });

  it("rejects an invalid messages payload with InvalidServerDataError", async () => {
    messagesMock.mockResolvedValue([message, { ...message, id: 0 }]);
    await expect(createSyncApi().getMessages(1, 0)).rejects.toBeInstanceOf(
      InvalidServerDataError,
    );
  });

  it("drops invalid profile entries individually and reports their count", async () => {
    profilesMock.mockResolvedValue([
      user,
      { userid: "x" } as unknown as User,
      { ...user, userid: "JANHIT00", hash: "h2" },
    ]);
    const onProfilesDropped = jest.fn();
    const profiles = await createSyncApi({ onProfilesDropped }).getProfiles();
    expect(profiles.map((profile) => profile.userid)).toEqual([
      "luweit01",
      "janhit00",
    ]);
    expect(onProfilesDropped).toHaveBeenCalledTimes(1);
    expect(onProfilesDropped).toHaveBeenCalledWith(1);
  });

  it("does not report dropped profiles when all are valid, and rejects a non-array profiles payload", async () => {
    const onProfilesDropped = jest.fn();
    await createSyncApi({ onProfilesDropped }).getProfiles();
    expect(onProfilesDropped).not.toHaveBeenCalled();
    profilesMock.mockResolvedValue(undefined as unknown as User[]);
    await expect(createSyncApi().getProfiles()).rejects.toBeInstanceOf(
      InvalidServerDataError,
    );
  });

  describe("postMessage", () => {
    it("sends chatid/text/important and resolves on success", async () => {
      const api = createSyncApi();
      await api.postMessage(3, "hallo", true);
      expect(postMessageMock).toHaveBeenCalledWith({
        chatid: 3,
        text: "hallo",
        important: true,
      });
    });

    it("maps ApiError 456 to InvalidTokenError without the server text", async () => {
      postMessageMock.mockRejectedValue(
        new ApiError(456, "secret server text"),
      );
      const error = await createSyncApi()
        .postMessage(3, "x", false)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidTokenError);
      expect((error as Error).message).not.toContain("secret");
    });

    it("maps ApiError 458 to ChatNotFoundError", async () => {
      postMessageMock.mockRejectedValue(new ApiError(458, "Invalid chatid: 3"));
      await expect(
        createSyncApi().postMessage(3, "x", false),
      ).rejects.toBeInstanceOf(ChatNotFoundError);
    });

    it("passes NetworkError and other ApiErrors through unchanged", async () => {
      const network = new NetworkError();
      postMessageMock.mockRejectedValue(network);
      await expect(createSyncApi().postMessage(3, "x", false)).rejects.toBe(
        network,
      );
      const other = new ApiError(500, "server broke");
      postMessageMock.mockRejectedValue(other);
      await expect(createSyncApi().postMessage(3, "x", false)).rejects.toBe(
        other,
      );
    });
  });

  describe("createChatActionsApi", () => {
    it("passes chat creation fields and maps 456", async () => {
      const api = createChatActionsApi();
      await api.createChat("Test", false, true);
      expect(createChatMock).toHaveBeenCalledWith({
        chatname: "Test",
        ispublic: false,
        directchat: true,
      });

      createChatMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(api.createChat("Test", false, false)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
    });

    it('passes useAdminKey false for invite', async () => {
      await createChatActionsApi().invite(7, "AbCd1234");
      expect(inviteMock).toHaveBeenCalledWith(7, "AbCd1234", false);
    });

    it("maps join and reject 456 to InvalidTokenError", async () => {
      joinChatMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(createChatActionsApi().joinChat(7)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
      rejectInviteMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(createChatActionsApi().rejectInvite(7)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
    });

    it("maps join and reject 458 to ChatActionRejectedError", async () => {
      joinChatMock.mockRejectedValue(new ApiError(458, "x"));
      await expect(createChatActionsApi().joinChat(7)).rejects.toBeInstanceOf(
        ChatActionRejectedError,
      );
      rejectInviteMock.mockRejectedValue(new ApiError(458, "x"));
      await expect(createChatActionsApi().rejectInvite(7)).rejects.toBeInstanceOf(
        ChatActionRejectedError,
      );
    });

    it("maps invalid-response 403 on join and reject, but preserves other 403 errors", async () => {
      joinChatMock.mockRejectedValue(
        new ApiError(403, INVALID_RESPONSE_MESSAGE),
      );
      await expect(createChatActionsApi().joinChat(7)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
      rejectInviteMock.mockRejectedValue(
        new ApiError(403, INVALID_RESPONSE_MESSAGE),
      );
      await expect(
        createChatActionsApi().rejectInvite(7),
      ).rejects.toBeInstanceOf(AccessDeniedError);

      const error = new ApiError(403, "Missing parameter");
      joinChatMock.mockRejectedValue(error);
      await expect(createChatActionsApi().joinChat(7)).rejects.toBe(error);
      rejectInviteMock.mockRejectedValue(error);
      await expect(createChatActionsApi().rejectInvite(7)).rejects.toBe(error);
    });

    it("passes join and reject network errors through unchanged", async () => {
      const network = new NetworkError();
      joinChatMock.mockRejectedValue(network);
      await expect(createChatActionsApi().joinChat(7)).rejects.toBe(network);
    });

    it("deletes a chat without the admin key", async () => {
      await createChatActionsApi().deleteChat(7);
      expect(deleteChatMock).toHaveBeenCalledWith(7, false);
    });

    it("maps delete 456 to InvalidTokenError and invalid-response 403 to AccessDeniedError", async () => {
      deleteChatMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(createChatActionsApi().deleteChat(7)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
      deleteChatMock.mockRejectedValue(
        new ApiError(403, INVALID_RESPONSE_MESSAGE),
      );
      await expect(createChatActionsApi().deleteChat(7)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    });

    it("passes other delete errors through unchanged", async () => {
      const other = new ApiError(500, "server broke");
      deleteChatMock.mockRejectedValue(other);
      await expect(createChatActionsApi().deleteChat(7)).rejects.toBe(other);
      const network = new NetworkError();
      deleteChatMock.mockRejectedValue(network);
      await expect(createChatActionsApi().deleteChat(7)).rejects.toBe(network);
    });

    it("leaves a chat and maps 456 and invalid-response 403", async () => {
      await createChatActionsApi().leaveChat(7);
      expect(leaveChatMock).toHaveBeenCalledWith(7);

      leaveChatMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(createChatActionsApi().leaveChat(7)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
      leaveChatMock.mockRejectedValue(
        new ApiError(403, INVALID_RESPONSE_MESSAGE),
      );
      await expect(createChatActionsApi().leaveChat(7)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    });

    it("passes 461 and other leave errors through unchanged", async () => {
      const owner = new ApiError(461, "owner");
      leaveChatMock.mockRejectedValue(owner);
      await expect(createChatActionsApi().leaveChat(7)).rejects.toBe(owner);
      const network = new NetworkError();
      leaveChatMock.mockRejectedValue(network);
      await expect(createChatActionsApi().leaveChat(7)).rejects.toBe(network);
    });

    it("posts a text with chatid and text only", async () => {
      await createChatActionsApi().postText(7, "cc1.text");
      expect(postMessageMock).toHaveBeenCalledWith({
        chatid: 7,
        text: "cc1.text",
      });
    });

    it("maps postText 456 to InvalidTokenError and 458 to ChatNotFoundError", async () => {
      postMessageMock.mockRejectedValue(new ApiError(456, "secret"));
      await expect(
        createChatActionsApi().postText(7, "cc1.text"),
      ).rejects.toBeInstanceOf(InvalidTokenError);
      postMessageMock.mockRejectedValue(new ApiError(458, "gone"));
      await expect(
        createChatActionsApi().postText(7, "cc1.text"),
      ).rejects.toBeInstanceOf(ChatNotFoundError);
    });

    it("passes postText network errors through unchanged", async () => {
      const network = new NetworkError();
      postMessageMock.mockRejectedValue(network);
      await expect(createChatActionsApi().postText(7, "cc1.text")).rejects.toBe(
        network,
      );
    });

    it("routes sync and chat action requests through the same gate", async () => {
      let time = 0;
      const starts: number[] = [];
      const gate = new RequestGate({
        now: () => time,
        sleep: async (milliseconds) => {
          time += milliseconds;
        },
      });
      chatsMock.mockImplementation(async () => {
        starts.push(time);
        return [chat];
      });
      createChatMock.mockImplementation(async () => {
        starts.push(time);
        return 42;
      });

      await createSyncApi(undefined, gate).getChats();
      await createChatActionsApi(gate).createChat("x", false, false);

      expect(starts).toEqual([0, 1000 / 3]);
    });
  });
});
