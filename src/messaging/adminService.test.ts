import { buildChatName } from "../envelope";
import { createMemoryAccountStorage } from "../storage/memory";
import { DEFAULT_APPEARANCE, toSharedAppearance } from "../utils/appearance";
import { AdminService } from "./adminService";
import type { ChatWriter } from "./chatWriter";

describe("AdminService", () => {
  test("owner is always admin and cannot be demoted", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([{
      id: 7,
      name: buildChatName({ kind: "system", moderation: false, purpose: "admin", name: "admin" }),
      visibility: "private",
      directchat: false,
      role: "owner",
      joined: true,
      ownerUserid: "abcdit01",
      members: [{ userid: "abcdit01", role: "owner" }],
    }], 100);
    await storage.systemAdmins.replaceProjected(7, [
      { userid: "abcdit01", isOwner: true },
    ], 100);

    const writer = {
      promoteAdmin: jest.fn(async () => undefined),
      demoteAdmin: jest.fn(async () => undefined),
      setSystemSetting: jest.fn(async () => undefined),
    } as unknown as ChatWriter;
    const service = new AdminService({
      getStorage: () => storage,
      getSelfUserid: () => "abcdit01",
      chatWriter: writer,
    });

    await expect(service.isOwner()).resolves.toBe(true);
    await expect(service.isAdmin()).resolves.toBe(true);
    await expect(service.demote("abcdit01")).rejects.toThrow("owner cannot be demoted");
  });

  test("only a projected administrator can promote another userid", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([{
      id: 5,
      name: buildChatName({ kind: "system", moderation: false, purpose: "admin", name: "admin" }),
      visibility: "private",
      directchat: false,
      role: "member",
      joined: true,
      ownerUserid: "abcdit01",
      members: [{ userid: "lukait01", role: "member" }],
    }], 100);

    const writer = {
      promoteAdmin: jest.fn(async () => undefined),
      demoteAdmin: jest.fn(async () => undefined),
      setSystemSetting: jest.fn(async () => undefined),
    } as unknown as ChatWriter;
    const service = new AdminService({
      getStorage: () => storage,
      getSelfUserid: () => "lukait01",
      chatWriter: writer,
    });

    await expect(service.promote("othrit01")).rejects.toThrow("Only an administrator");
  });

  test("an administrator can publish a validated shared appearance setting", async () => {
    const storage = createMemoryAccountStorage();
    await storage.chats.applySnapshot([{
      id: 7,
      name: buildChatName({ kind: "system", moderation: false, purpose: "admin", name: "admin" }),
      visibility: "private",
      directchat: false,
      role: "owner",
      joined: true,
      ownerUserid: "abcdit01",
      members: [{ userid: "abcdit01", role: "owner" }],
    }], 100);
    await storage.systemAdmins.replaceProjected(7, [
      { userid: "abcdit01", isOwner: true },
    ], 100);

    const writer = {
      promoteAdmin: jest.fn(async () => undefined),
      demoteAdmin: jest.fn(async () => undefined),
      setSystemSetting: jest.fn(async () => undefined),
    } as unknown as ChatWriter;
    const service = new AdminService({
      getStorage: () => storage,
      getSelfUserid: () => "abcdit01",
      chatWriter: writer,
    });
    const appearance = toSharedAppearance(DEFAULT_APPEARANCE);

    await service.setSetting("appearance", appearance);

    expect(writer.setSystemSetting).toHaveBeenCalledWith(7, "appearance", appearance);
    await expect(service.setSetting("appearance", {
      ...appearance,
      buttonWidth: "unknown",
    })).rejects.toThrow("Invalid value for setting");
  });
});
