import { chatHeaderOf, isValidUserid } from "../envelope";
import type { SystemSettingKey } from "../storage/settingsRegistry";
import { SYSTEM_SETTINGS, validateSystemSetting } from "../storage/settingsRegistry";
import type { AccountStorage } from "../storage/ports";
import type { ChatWriter } from "./chatWriter";

export type AdminServiceDeps = {
  getStorage: () => AccountStorage | null;
  getSelfUserid: () => string | null;
  chatWriter: ChatWriter;
};

export class AdminService {
  constructor(private readonly deps: AdminServiceDeps) {}

  private async adminChat(): Promise<{
    chatId: number;
    ownerUserid: string | null;
  } | null> {
    const storage = this.deps.getStorage();
    if (!storage) return null;
    const chats = await storage.chats.list();
    const candidates = chats.filter((chat) =>
      chatHeaderOf(chat)?.kind === "system" &&
      chatHeaderOf(chat)?.purpose === "admin",
    );
    candidates.sort((left, right) => left.id - right.id);
    const chat = candidates[0];
    return chat ? { chatId: chat.id, ownerUserid: chat.ownerUserid } : null;
  }

  async isAdmin(userid?: string): Promise<boolean> {
    const target = (userid ?? this.deps.getSelfUserid())?.toLowerCase();
    if (!target) return false;
    const chat = await this.adminChat();
    if (!chat) return false;
    const storage = this.deps.getStorage();
    if (!storage) return false;
    if (chat.ownerUserid?.toLowerCase() === target) return true;
    const admins = await storage.systemAdmins.listByChat(chat.chatId);
    return admins.some((admin) => admin.userid.toLowerCase() === target);
  }

  async isOwner(userid?: string): Promise<boolean> {
    const target = (userid ?? this.deps.getSelfUserid())?.toLowerCase();
    if (!target) return false;
    const chat = await this.adminChat();
    return chat?.ownerUserid?.toLowerCase() === target;
  }

  async getAdmins(): Promise<{ userid: string; isOwner: boolean }[]> {
    const chat = await this.adminChat();
    if (!chat) return [];
    const storage = this.deps.getStorage();
    if (!storage) return [];
    return (await storage.systemAdmins.listByChat(chat.chatId))
      .map((admin) => ({ userid: admin.userid, isOwner: admin.isOwner }));
  }

  async getSetting(key: SystemSettingKey): Promise<unknown | null> {
    if (!Object.hasOwn(SYSTEM_SETTINGS, key)) return null;
    const chat = await this.adminChat();
    if (!chat) return null;
    const storage = this.deps.getStorage();
    if (!storage) return null;
    const row = (await storage.systemSettings.listByChat(chat.chatId))
      .find((setting) => setting.key === key);
    return row ? JSON.parse(row.value) : null;
  }

  async getSettings(): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(SYSTEM_SETTINGS) as SystemSettingKey[]) {
      const value = await this.getSetting(key);
      if (value !== null) result[key] = value;
    }
    return result;
  }

  async setSetting(key: SystemSettingKey, value: unknown): Promise<void> {
    if (!Object.hasOwn(SYSTEM_SETTINGS, key)) {
      throw new Error(`Unknown setting: ${key}`);
    }
    if (!validateSystemSetting(key, value)) {
      throw new Error(`Invalid value for setting: ${key}`);
    }
    if (!(await this.isAdmin())) throw new Error("Only an administrator can change settings");
    const chat = await this.adminChat();
    if (!chat) throw new Error("Admin system chat is unavailable");
    await this.deps.chatWriter.setSystemSetting(chat.chatId, key, value);
  }

  async promote(userid: string): Promise<void> {
    if (!isValidUserid(userid)) throw new Error("Invalid userid");
    if (!(await this.isAdmin())) throw new Error("Only an administrator can grant roles");
    const chat = await this.adminChat();
    if (!chat) throw new Error("Admin system chat is unavailable");
    await this.deps.chatWriter.promoteAdmin(chat.chatId, userid);
  }

  async demote(userid: string): Promise<void> {
    if (!isValidUserid(userid)) throw new Error("Invalid userid");
    if (await this.isOwner(userid)) throw new Error("The owner cannot be demoted");
    if (!(await this.isAdmin())) throw new Error("Only an administrator can revoke roles");
    const chat = await this.adminChat();
    if (!chat) throw new Error("Admin system chat is unavailable");
    await this.deps.chatWriter.demoteAdmin(chat.chatId, userid);
  }
}
