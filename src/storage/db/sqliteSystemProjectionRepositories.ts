import { asc, eq } from "drizzle-orm";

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
import {
  toSystemAdminRow,
  toSystemSettingRow,
  toUserMetadataRow,
} from "./mappers";
import { systemAdmins, systemSettings, userMetadata } from "./schema";
import type { SqliteDb } from "./types";

export class SqliteSystemAdminRepository implements SystemAdminRepository {
  constructor(private readonly db: SqliteDb) {}

  async listByChat(chatId: number): Promise<SystemAdminRow[]> {
    return this.db
      .select()
      .from(systemAdmins)
      .where(eq(systemAdmins.chatId, chatId))
      .orderBy(asc(systemAdmins.userid))
      .all()
      .map(toSystemAdminRow);
  }

  async listAll(): Promise<SystemAdminRow[]> {
    return this.db
      .select()
      .from(systemAdmins)
      .orderBy(asc(systemAdmins.chatId), asc(systemAdmins.userid))
      .all()
      .map(toSystemAdminRow);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemAdminInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(systemAdmins).where(eq(systemAdmins.chatId, chatId)).run();
      for (const row of rows) {
        tx.insert(systemAdmins)
          .values({
            chatId,
            userid: row.userid.toLowerCase(),
            isOwner: row.isOwner,
            updatedAt: now,
          })
          .run();
      }
    });
  }
}

export class SqliteSystemSettingRepository implements SystemSettingRepository {
  constructor(private readonly db: SqliteDb) {}

  async listByChat(chatId: number): Promise<SystemSettingRow[]> {
    return this.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.chatId, chatId))
      .orderBy(asc(systemSettings.key))
      .all()
      .map(toSystemSettingRow);
  }

  async listAll(): Promise<SystemSettingRow[]> {
    return this.db
      .select()
      .from(systemSettings)
      .orderBy(asc(systemSettings.chatId), asc(systemSettings.key))
      .all()
      .map(toSystemSettingRow);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedSystemSettingInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(systemSettings).where(eq(systemSettings.chatId, chatId)).run();
      for (const row of rows) {
        tx.insert(systemSettings)
          .values({
            chatId,
            key: row.key,
            value: row.value,
            updatedAt: now,
          })
          .run();
      }
    });
  }
}

export class SqliteUserMetadataRepository implements UserMetadataRepository {
  constructor(private readonly db: SqliteDb) {}

  async listByChat(chatId: number): Promise<UserMetadataRow[]> {
    return this.db
      .select()
      .from(userMetadata)
      .where(eq(userMetadata.chatId, chatId))
      .orderBy(asc(userMetadata.userid), asc(userMetadata.key))
      .all()
      .map(toUserMetadataRow);
  }

  async listAll(): Promise<UserMetadataRow[]> {
    return this.db
      .select()
      .from(userMetadata)
      .orderBy(
        asc(userMetadata.chatId),
        asc(userMetadata.userid),
        asc(userMetadata.key),
      )
      .all()
      .map(toUserMetadataRow);
  }

  async replaceProjected(
    chatId: number,
    rows: readonly ProjectedUserMetadataInput[],
    now: number,
  ): Promise<void> {
    this.db.transaction((tx) => {
      tx.delete(userMetadata).where(eq(userMetadata.chatId, chatId)).run();
      for (const row of rows) {
        tx.insert(userMetadata)
          .values({
            chatId,
            userid: row.userid.toLowerCase(),
            key: row.key,
            value: row.value,
            updatedAt: now,
          })
          .run();
      }
    });
  }
}
