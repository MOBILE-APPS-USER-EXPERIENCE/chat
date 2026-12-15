/** @jest-environment node */

import { buildChatName, encodeEvent } from "../../envelope";
import { openTestDatabase } from "../../storage/__tests__/sqliteTestDb";
import { createSqliteAccountStorage } from "../../storage/db/sqliteAccountStorage";
import { MemoryAccountStorageFactory } from "../../storage/memory";
import type { AccountStorage } from "../../storage/ports";
import type { ChatSnapshot, RawMessageInput } from "../../storage/types";
import {
  PROJECTION_VERSION,
  ProjectionService,
  membersKeyOf,
} from "../projectionService";
import { postChatsOf } from "../strictChat";

const owner = "abcdit01";
const member = "efghit02";

const strictName = buildChatName({ kind: "group", moderation: false, name: "Strict" });

const snapshot = (id: number, overrides: Partial<ChatSnapshot> = {}): ChatSnapshot => ({
  id,
  name: `Chat ${id}`,
  visibility: "private",
  directchat: false,
  role: "member",
  joined: true,
  ownerUserid: owner,
  members: [],
  ...overrides,
});

const row = (id: number, userid: string, text: string | null): RawMessageInput => ({
  id,
  userid,
  userNick: null,
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: 1000 + id,
  important: false,
  text,
  photoId: null,
  fileId: null,
  position: null,
});

const event = (id: string, type: string, payload: Record<string, unknown> = {}): string =>
  encodeEvent({ id, type, payload });

const MESSAGE_EVENT = "event-msg-0001";

/** A strict chat with one message, one reaction and one tag. */
const strictRows = (): RawMessageInput[] => [
  row(1, owner, event("event-joined-a1", "joined")),
  row(2, member, event("event-joined-b1", "joined")),
  row(3, owner, event(MESSAGE_EVENT, "message", { text: "Hallo" })),
  row(4, member, event("event-react-01", "reaction", {
    target: MESSAGE_EVENT,
    emoji: "👍",
    active: true,
  })),
  row(5, owner, event("event-tag-0001", "tag", {
    target: MESSAGE_EVENT,
    tag: "Prüfung",
    active: true,
  })),
];

const opened: AccountStorage[] = [];

afterEach(async () => {
  jest.useRealTimers();
  await Promise.all(opened.splice(0).map((storage) => storage.close()));
});

type MakeStorage = () => Promise<AccountStorage>;

const backends: [string, MakeStorage][] = [
  [
    "memory",
    async () => {
      const storage = await new MemoryAccountStorageFactory().open("projection");
      opened.push(storage);
      return storage;
    },
  ],
  [
    "sqlite",
    async () => {
      const database = openTestDatabase();
      const storage = createSqliteAccountStorage(database.db, async () => database.close());
      opened.push(storage);
      return storage;
    },
  ],
];

type Harness = {
  storage: AccountStorage;
  state: { time: number; current: boolean };
  service: ProjectionService;
};

async function harness(
  makeStorage: MakeStorage,
  options: { debounceMs?: number; onRebuilt?: (chatId: number) => void } = {},
): Promise<Harness> {
  const storage = await makeStorage();
  const state = { time: 5_000, current: true };
  const service = new ProjectionService({
    storage,
    selfUserid: owner,
    now: () => state.time,
    isCurrent: () => state.current,
    ...(options.debounceMs === undefined ? {} : { debounceMs: options.debounceMs }),
    ...(options.onRebuilt === undefined ? {} : { onRebuilt: options.onRebuilt }),
  });
  return { storage, state, service };
}

/** Seeds chat 1 as a strict chat and chat 2 as a foreign chat. */
async function seed(storage: AccountStorage, rows = strictRows()): Promise<void> {
  await storage.chats.applySnapshot(
    [
      snapshot(1, {
        name: strictName,
        role: "owner",
        members: [
          { userid: owner, role: "owner" },
          { userid: member, role: "member" },
        ],
      }),
      snapshot(2, { members: [{ userid: owner, role: "owner" }] }),
    ],
    1_000,
  );
  await storage.messages.appendBatch(1, rows, 1_000);
}

describe("membersKeyOf", () => {
  it("is stable against the order the repository returns", () => {
    const a = membersKeyOf([
      { userid: "b", role: "member" },
      { userid: "a", role: "owner" },
    ]);
    const b = membersKeyOf([
      { userid: "a", role: "owner" },
      { userid: "b", role: "member" },
    ]);
    expect(a).toBe(b);
  });

  it("ignores the case of the userid but not the role", () => {
    expect(membersKeyOf([{ userid: "AbC", role: "member" }])).toBe(
      membersKeyOf([{ userid: "abc", role: "member" }]),
    );
    expect(membersKeyOf([{ userid: "abc", role: "member" }])).not.toBe(
      membersKeyOf([{ userid: "abc", role: "owner" }]),
    );
  });

  it("changes when a member joins or leaves", () => {
    const before = membersKeyOf([{ userid: owner, role: "owner" }]);
    const after = membersKeyOf([
      { userid: owner, role: "owner" },
      { userid: member, role: "member" },
    ]);
    expect(before).not.toBe(after);
  });
});

describe.each(backends)("ProjectionService (%s storage)", (_name, makeStorage) => {
  it("uses unjoined post metadata and does not store forum message tags or reactions", async () => {
    const { storage, service } = await harness(makeStorage);
    const forum = snapshot(1, {
      name: buildChatName({ kind: "forum", moderation: false, name: "Forum" }),
      visibility: "public",
    });
    const post = snapshot(2, {
      name: buildChatName({ kind: "forum-post", moderation: false, name: "Post" }),
      visibility: "public", joined: false, ownerUserid: member,
    });
    await storage.chats.applySnapshot([forum], 1_000);
    await storage.messages.appendBatch(1, strictRows(), 1_000);
    await service.rebuildChat(1);
    const before = await storage.chatProjections.get(1);
    await storage.chats.applySnapshot([forum, post], 2_000);
    await service.rebuildChat(1);
    const after = await storage.chatProjections.get(1);
    expect(after?.membersKey).not.toBe(before?.membersKey);
    expect(await storage.messageTags.listByChat(1)).toEqual([]);
    expect(await storage.messageReactions.listByChat(1)).toEqual([]);
    await storage.chats.applySnapshot([forum], 3_000);
    const chats = postChatsOf(await storage.chats.list());
    expect(chats.get(2)?.gone).toBe(true);
  });

  it("writes the projected tags, reactions and the state row", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage);

    await expect(service.rebuildChat(1)).resolves.toBe("projected");

    expect(await storage.messageTags.listByChat(1)).toEqual([
      {
        chatId: 1,
        target: MESSAGE_EVENT,
        tagKey: "prüfung",
        display: "Prüfung",
        updatedAt: 5_000,
      },
    ]);
    expect(await storage.messageReactions.listByChat(1)).toEqual([
      {
        chatId: 1,
        target: MESSAGE_EVENT,
        userid: member,
        emoji: "👍",
        updatedAt: 5_000,
      },
    ]);
    expect(await storage.chatProjections.get(1)).toEqual({
      chatId: 1,
      version: PROJECTION_VERSION,
      upToId: 5,
      unreadCount: 0,
      membersKey: membersKeyOf([
        { userid: owner, role: "owner" },
        { userid: member, role: "member" },
      ]),
      displayName: "Strict",
      lastVisibleId: 3,
      lastText: "Hallo",
      lastAuthor: owner,
      lastTime: 1_003,
      updatedAt: 5_000,
    });
  });

  it("writes system admin and profile projection tables", async () => {
    const { storage, state, service } = await harness(makeStorage);
    const adminName = buildChatName({
      kind: "system",
      moderation: false,
      name: "admin",
      purpose: "admin",
    });
    const profilesName = buildChatName({
      kind: "system",
      moderation: false,
      name: "profiles",
      purpose: "profiles",
    });
    await storage.chats.applySnapshot(
      [
        snapshot(1, {
          name: adminName,
          role: "owner",
          ownerUserid: owner,
          members: [
            { userid: owner, role: "owner" },
            { userid: member, role: "member" },
          ],
        }),
        snapshot(2, {
          name: profilesName,
          role: "member",
          ownerUserid: owner,
          members: [
            { userid: owner, role: "owner" },
            { userid: member, role: "member" },
          ],
        }),
      ],
      1_000,
    );
    await storage.messages.appendBatch(
      1,
      [
        row(
          1,
          owner,
          event("admin-grant", "role.grant", { userid: member }),
        ),
        row(
          2,
          member,
          event("admin-setting", "registry.set", {
            key: "support_url",
            value: "https://example.invalid",
          }),
        ),
      ],
      1_000,
    );
    await storage.messages.appendBatch(
      2,
      [
        row(
          1,
          member,
          event("profile-status", "profile.set", {
            key: "status",
            value: "Available",
          }),
        ),
        row(
          2,
          member,
          event("profile-bio", "profile.set", {
            key: "bio",
            value: "About me",
          }),
        ),
        {
          ...row(3, member, event("profile-avatar", "avatar")),
          photoId: "photo-1",
        },
      ],
      1_000,
    );

    await expect(service.rebuildChat(1)).resolves.toBe("projected");
    await expect(service.rebuildChat(2)).resolves.toBe("projected");

    expect(await storage.systemAdmins.listByChat(1)).toEqual([
      { chatId: 1, userid: owner, isOwner: true, updatedAt: state.time },
      { chatId: 1, userid: member, isOwner: false, updatedAt: state.time },
    ]);
    expect(await storage.systemSettings.listByChat(1)).toEqual([]);
    expect(await storage.userMetadata.listByChat(2)).toEqual([
      { chatId: 2, userid: member, key: "avatar", value: "photo-1", updatedAt: state.time },
      { chatId: 2, userid: member, key: "bio", value: "About me", updatedAt: state.time },
      { chatId: 2, userid: member, key: "status", value: "Available", updatedAt: state.time },
    ]);
  });

  it("stores the number of visible incoming messages after this account's read position", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage, [
      row(1, owner, event("event-joined-a1", "joined")),
      row(2, member, event("event-joined-b1", "joined")),
      row(3, member, event("event-member-01", "message", { text: "read" })),
      row(4, member, event("event-member-02", "message", { text: "unread" })),
      row(5, owner, event("event-read-0001", "read", { target: "event-member-01" })),
    ]);

    await service.rebuildChat(1);

    expect((await storage.chatProjections.get(1))?.unreadCount).toBe(1);
  });

  it("never projects a foreign chat into the tables", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage);

    await expect(service.rebuildChat(2)).resolves.toBe("skipped");
    expect(await storage.messageTags.listByChat(2)).toEqual([]);
    expect(await storage.messageReactions.listByChat(2)).toEqual([]);
    expect(await storage.chatProjections.get(2)).toBeNull();
  });

  it("skips an unknown chat", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage);
    await expect(service.rebuildChat(99)).resolves.toBe("skipped");
  });

  it("reports a finished rebuild so the chat list and the search reload", async () => {
    const rebuilt: number[] = [];
    const { storage, service } = await harness(makeStorage, {
      onRebuilt: (chatId) => rebuilt.push(chatId),
    });
    await seed(storage);

    await service.rebuildChat(1);
    expect(rebuilt).toEqual([1]);
    // A skipped chat wrote nothing, so nothing is reported.
    await service.rebuildChat(2);
    expect(rebuilt).toEqual([1]);
  });

  it("replaces the previous projected rows instead of appending", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage);
    await service.rebuildChat(1);

    // A second rebuild with the tag removed must drop the row.
    await storage.messages.appendBatch(
      1,
      [
        row(6, owner, event("event-tag-0002", "tag", {
          target: MESSAGE_EVENT,
          tag: "Prüfung",
          active: false,
        })),
      ],
      2_000,
    );
    await expect(service.rebuildChat(1)).resolves.toBe("projected");
    expect(await storage.messageTags.listByChat(1)).toEqual([]);
    expect(await storage.messageReactions.listByChat(1)).toHaveLength(1);
  });

  it("clips the preview text to 200 units without splitting a surrogate pair", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage, [
      row(1, owner, event("event-joined-a1", "joined")),
      row(2, owner, event("event-msg-0002", "message", {
        text: `${"a".repeat(199)}😀${"b".repeat(20)}`,
      })),
    ]);

    await service.rebuildChat(1);

    const state = await storage.chatProjections.get(1);
    expect(state?.lastText).toBe("a".repeat(199));
  });

  it("aborts without writing when isCurrent turns false", async () => {
    const { storage, state, service } = await harness(makeStorage);
    await seed(storage);
    state.current = false;

    await expect(service.rebuildChat(1)).resolves.toBe("aborted");
    expect(await storage.messageTags.listByChat(1)).toEqual([]);
    expect(await storage.chatProjections.get(1)).toBeNull();
  });

  it("replaces all projection tables atomically and leaves the state stale on failure", async () => {
    const { storage } = await harness(makeStorage);
    await seed(storage);
    const failing: AccountStorage = {
      ...storage,
      chatProjections: {
        ...storage.chatProjections,
        replaceAll: async () => {
          throw new Error("disk full");
        },
      },
    };
    const broken = new ProjectionService({
      storage: failing,
      selfUserid: owner,
      now: () => 5_000,
      isCurrent: () => true,
    });

    await expect(broken.rebuildChat(1)).rejects.toThrow("disk full");
    // The atomic replacement made no partial change, so the next trigger rebuilds again.
    expect(await storage.messageTags.listByChat(1)).toEqual([]);
    expect(await storage.chatProjections.get(1)).toBeNull();
  });

  it("records a changed member list in the state row", async () => {
    const { storage, service } = await harness(makeStorage);
    await seed(storage);
    await service.rebuildChat(1);
    const before = await storage.chatProjections.get(1);

    await storage.chats.applySnapshot(
      [
        snapshot(1, {
          name: strictName,
          role: "owner",
          members: [
            { userid: owner, role: "owner" },
            { userid: member, role: "member" },
            { userid: "ijklit03", role: "member" },
          ],
        }),
      ],
      2_000,
    );
    await service.rebuildChat(1);

    const after = await storage.chatProjections.get(1);
    expect(after?.membersKey).not.toBe(before?.membersKey);
  });
});

describe("ProjectionService.schedule", () => {
  it("debounces several requests of the same chat into one rebuild", async () => {
    jest.useFakeTimers();
    const { storage, service } = await harness(backends[0][1], { debounceMs: 250 });
    await seed(storage);
    const listAll = jest.spyOn(storage.messages, "listAll");

    service.schedule(1);
    service.schedule(1);
    service.schedule(1);
    expect(listAll).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(250);
    expect(listAll).toHaveBeenCalledTimes(1);
    expect(await storage.chatProjections.get(1)).not.toBeNull();
  });

  it("runs one trailing rebuild when a request arrives while one is running", async () => {
    jest.useFakeTimers();
    const { storage, service } = await harness(backends[0][1], { debounceMs: 250 });
    await seed(storage);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = storage.messages.listAll.bind(storage.messages);
    let calls = 0;
    jest.spyOn(storage.messages, "listAll").mockImplementation(async (chatId) => {
      calls += 1;
      if (calls === 1) await gate;
      return original(chatId);
    });

    service.schedule(1);
    await jest.advanceTimersByTimeAsync(250);
    expect(calls).toBe(1);

    // Arrives while the first rebuild is still blocked on the gate.
    service.schedule(1);
    release();
    await jest.advanceTimersByTimeAsync(250);

    expect(calls).toBe(2);
  });

  it("does nothing after dispose", async () => {
    jest.useFakeTimers();
    const { storage, service } = await harness(backends[0][1], { debounceMs: 250 });
    await seed(storage);
    const listAll = jest.spyOn(storage.messages, "listAll");

    service.schedule(1);
    service.dispose();
    await jest.advanceTimersByTimeAsync(1_000);

    expect(listAll).not.toHaveBeenCalled();
    expect(await storage.chatProjections.get(1)).toBeNull();
  });
});
