import {
  MemoryAccountStorageFactory,
  MemoryRegistryRepository,
} from "../memory";
import type { AccountStorage } from "../ports";
import { attachmentRepositoryContract } from "./contracts/attachments.contract";
import { chatProjectionRepositoryContract } from "./contracts/chatProjections.contract";
import { chatRepositoryContract } from "./contracts/chats.contract";
import { messageRepositoryContract } from "./contracts/messages.contract";
import { outboxRepositoryContract } from "./contracts/outbox.contract";
import { profileRepositoryContract } from "./contracts/profiles.contract";
import { messageReactionRepositoryContract } from "./contracts/reactions.contract";
import { registryRepositoryContract } from "./contracts/registry.contract";
import { settingsRepositoryContract } from "./contracts/settings.contract";
import { messageTagRepositoryContract } from "./contracts/tags.contract";
import {
  systemAdminRepositoryContract,
  systemSettingRepositoryContract,
  userMetadataRepositoryContract,
} from "./contracts/systemProjections.contract";

// The contracts never close what `make` returns; the runner owns the cleanup.
const openStorages: AccountStorage[] = [];

afterEach(async () => {
  await Promise.all(openStorages.splice(0).map((storage) => storage.close()));
});

const makeStorage = async (): Promise<AccountStorage> => {
  const storage = await new MemoryAccountStorageFactory().open("test");
  openStorages.push(storage);
  return storage;
};

chatRepositoryContract("memory", makeStorage);
attachmentRepositoryContract("memory", makeStorage);
messageRepositoryContract("memory", makeStorage);
outboxRepositoryContract("memory", makeStorage);
profileRepositoryContract("memory", makeStorage);
settingsRepositoryContract("memory", makeStorage);
messageTagRepositoryContract("memory", makeStorage);
messageReactionRepositoryContract("memory", makeStorage);
chatProjectionRepositoryContract("memory", makeStorage);
systemAdminRepositoryContract("memory", makeStorage);
systemSettingRepositoryContract("memory", makeStorage);
userMetadataRepositoryContract("memory", makeStorage);
registryRepositoryContract("memory", async () => {
  let nextId = 0;
  return new MemoryRegistryRepository({
    now: () => 123,
    newId: () => `id-${++nextId}`,
  });
});

it("removes cached photos and Main Chat media when an account is destroyed", async () => {
  const factory = new MemoryAccountStorageFactory();
  const storage = await factory.open("account");
  await storage.attachments.upsert({ photoId: "p", base64: "YQ==", contentType: null, updatedAt: 1 });
  await storage.mainChatMedia.append([{ id: 1, userHash: "u", text: "event", photoId: "p" }], 1);
  await factory.destroy("account");
  const reopened = await factory.open("account");
  expect(await reopened.attachments.get("p", 1)).toBeNull();
  expect(await reopened.mainChatMedia.list()).toEqual([]);
});
