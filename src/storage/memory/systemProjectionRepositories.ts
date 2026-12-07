import type {
  SystemAdminRepository,
  SystemSettingRepository,
  UserMetadataRepository,
} from "../ports";
import type {
  ProjectedSystemAdminInput,
  ProjectedSystemSettingInput,
  ProjectedUserMetadataInput,
  SystemAdminRow,
  SystemSettingRow,
  UserMetadataRow,
} from "../types";
import { MemoryDb, clientDataKey, compareCodeUnits } from "./memoryStorage";

function copyAdmin(row: SystemAdminRow): SystemAdminRow {
  return {
    chatId: row.chatId,
    userid: row.userid,
    isOwner: row.isOwner,
    updatedAt: row.updatedAt,
  };
}

function compareAdmins(left: SystemAdminRow, right: SystemAdminRow): number {
  return (
    compareCodeUnits(left.userid, right.userid) ||
    left.chatId - right.chatId
  );
}

export class MemorySystemAdminRepository implements SystemAdminRepository {
  constructor(private readonly db: MemoryDb) {}

  async listByChat(chatId: number): Promise<SystemAdminRow[]> {
    return [...(this.db.systemAdmins.get(chatId)?.values() ?? [])]
      .sort(compareAdmins)
      .map(copyAdmin);
  }

  async listAll(): Promise<SystemAdminRow[]> {
    return [...this.db.systemAdmins.values()]
      .flatMap((bucket) => [...bucket.values()])
      .sort((left, right) =>
        left.chatId - right.chatId || compareAdmins(left, right),
      )
      .map(copyAdmin);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemAdminInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const next = new Map<string, SystemAdminRow>();
    for (const row of rows) {
      const userid = row.userid.toLowerCase();
      if (next.has(userid)) {
        throw new Error(`UNIQUE constraint failed: system_admins ${userid}`);
      }
      next.set(userid, {
        chatId,
        userid,
        isOwner: row.isOwner,
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.systemAdmins.delete(chatId);
    else this.db.systemAdmins.set(chatId, next);
  }
}

function copySetting(row: SystemSettingRow): SystemSettingRow {
  return {
    chatId: row.chatId,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}

export class MemorySystemSettingRepository implements SystemSettingRepository {
  constructor(private readonly db: MemoryDb) {}

  async listByChat(chatId: number): Promise<SystemSettingRow[]> {
    return [...(this.db.systemSettings.get(chatId)?.values() ?? [])]
      .sort((left, right) => compareCodeUnits(left.key, right.key))
      .map(copySetting);
  }

  async listAll(): Promise<SystemSettingRow[]> {
    return [...this.db.systemSettings.values()]
      .flatMap((bucket) => [...bucket.values()])
      .sort((left, right) =>
        left.chatId - right.chatId || compareCodeUnits(left.key, right.key),
      )
      .map(copySetting);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemSettingInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const next = new Map<string, SystemSettingRow>();
    for (const row of rows) {
      if (next.has(row.key)) {
        throw new Error(`UNIQUE constraint failed: system_settings ${row.key}`);
      }
      next.set(row.key, {
        chatId,
        key: row.key,
        value: row.value,
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.systemSettings.delete(chatId);
    else this.db.systemSettings.set(chatId, next);
  }
}

function copyMetadata(row: UserMetadataRow): UserMetadataRow {
  return {
    chatId: row.chatId,
    userid: row.userid,
    key: row.key,
    value: row.value,
    updatedAt: row.updatedAt,
  };
}

export class MemoryUserMetadataRepository implements UserMetadataRepository {
  constructor(private readonly db: MemoryDb) {}

  async listByChat(chatId: number): Promise<UserMetadataRow[]> {
    return [...(this.db.userMetadata.get(chatId)?.values() ?? [])]
      .sort((left, right) =>
        compareCodeUnits(left.userid, right.userid) ||
        compareCodeUnits(left.key, right.key),
      )
      .map(copyMetadata);
  }

  async listAll(): Promise<UserMetadataRow[]> {
    return [...this.db.userMetadata.values()]
      .flatMap((bucket) => [...bucket.values()])
      .sort((left, right) =>
        left.chatId - right.chatId ||
        compareCodeUnits(left.userid, right.userid) ||
        compareCodeUnits(left.key, right.key),
      )
      .map(copyMetadata);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedUserMetadataInput[],
    now: number,
  ): Promise<void> {
    if (rows.length > 0 && !this.db.chats.has(chatId)) {
      throw new Error(`FOREIGN KEY: unknown chat ${chatId}`);
    }
    const next = new Map<string, UserMetadataRow>();
    for (const row of rows) {
      const userid = row.userid.toLowerCase();
      const key = clientDataKey(userid, row.key);
      if (next.has(key)) {
        throw new Error(`UNIQUE constraint failed: user_metadata ${key}`);
      }
      next.set(key, {
        chatId,
        userid,
        key: row.key,
        value: row.value,
        updatedAt: now,
      });
    }
    if (next.size === 0) this.db.userMetadata.delete(chatId);
    else this.db.userMetadata.set(chatId, next);
  }
}
