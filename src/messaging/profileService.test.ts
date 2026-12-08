import { buildChatName } from "../envelope";
import { createMemoryAccountStorage } from "../storage/memory";
import { ProfileService } from "./profileService";
import type { ChatWriter } from "./chatWriter";
import { OutboxService } from "./outboxService";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4zwAAAgAB/2JJPmAAAAAASUVORK5CYII=";

describe("ProfileService", () => {
  test("outbox sends the avatar photo_uri with the avatar event", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([{
      id: 9,
      name: buildChatName({ kind: "system", moderation: false, purpose: "profiles", name: "profiles" }),
      visibility: "private",
      directchat: false,
      role: "member",
      joined: true,
      ownerUserid: "owner01",
      members: [{ userid: "member01", role: "member" }],
    }], 100);

    const postMessage = jest.fn(async () => undefined);
    const api = {
      getChats: jest.fn(async () => []),
      getProfiles: jest.fn(async () => []),
      getMessages: jest.fn(async () => []),
      postMessage,
      getPhoto: jest.fn(async () => {
        return {
          blob: new Blob(["avatar"], { type: "image/png" }),
          contentType: "image/png",
          contentDisposition: null,
        };
      }),
    };
    const service = new OutboxService({
      api,
      storage,
      now: () => 100,
      isCurrent: () => true,
      isNetworkError: () => false,
      newId: () => "avatar-event",
    });
    await service.enqueueEvent(9, { type: "avatar", payload: {} }, PNG_1X1);
    await service.drain();

    expect(postMessage).toHaveBeenCalledWith(9, expect.any(String), false, PNG_1X1);
  });

  test("queues an avatar envelope and one photo in the outbox", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([{
      id: 9,
      name: buildChatName({ kind: "system", moderation: false, purpose: "profiles", name: "profiles" }),
      visibility: "private",
      directchat: false,
      role: "member",
      joined: true,
      ownerUserid: "owner01",
      members: [{ userid: "member01", role: "member" }],
    }], 100);

    const writer = {
      setProfileMetadata: jest.fn(async () => undefined),
      setOwnAvatar: jest.fn(async (_chatId: number, photo: string) => {
        await storage.outbox.enqueue({
          chatId: 9,
          text: "cc1.avatar",
          important: false,
          photoUri: photo,
          fileUri: null,
          position: null,
        }, "avatar-event", 100);
      }),
      removeOwnAvatar: jest.fn(async () => undefined),
    } as unknown as ChatWriter;
    const service = new ProfileService({
      getStorage: () => storage,
      getSelfUserid: () => "member01",
      chatWriter: writer,
      fetchPhoto: async () => {
        throw new Error("not used");
      },
      now: () => 100,
    });

    await service.setOwnAvatar(PNG_1X1);
    const [row] = await storage.outbox.listByChat(9);
    expect(row?.photoUri).toBe(PNG_1X1);
  });

  test("rejects metadata outside status and bio", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([], 100);
    const service = new ProfileService({
      getStorage: () => storage,
      getSelfUserid: () => "member01",
      chatWriter: {} as ChatWriter,
      fetchPhoto: async () => {
        throw new Error("not used");
      },
      now: () => 100,
    });

    await expect(
      service.setOwnMetadata("status" as "status", "x".repeat(81)),
    ).rejects.toThrow("too long");
  });
});
