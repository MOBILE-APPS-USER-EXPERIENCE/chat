/** @jest-environment node */

import type { ChatRow } from "../../storage/types";
import { getOrCreateCourseChat, type CourseChatActions } from "../course-chat";

const selection = { studyProgram: "SWB", module: "AlgoDat" } as const;

function chat(patch: Partial<ChatRow> = {}): ChatRow {
  return {
    id: 1,
    name: "[Vorlesung] SWB · AlgoDat",
    visibility: "public",
    directchat: false,
    role: "none",
    joined: false,
    ownerUserid: "owner",
    firstSeenAt: 1,
    missingSince: null,
    goneAt: null,
    strictUpgrade: null,
    syncedAt: 1,
    polledUpTo: 0,
    lastPolledAt: null,
    ...patch,
  };
}

function actions(): CourseChatActions & { created: string[]; joined: number[] } {
  const created: string[] = [];
  const joined: number[] = [];
  return {
    created,
    joined,
    createGroup: async ({ name }) => {
      created.push(name);
      return { chatId: 50, refreshed: true };
    },
    joinChat: async (chatId) => {
      joined.push(chatId);
      return { refreshed: true };
    },
  };
}

describe("getOrCreateCourseChat", () => {
  it("opens a joined main chat without server calls", async () => {
    const api = actions();
    await expect(getOrCreateCourseChat([chat({ joined: true })], "vorlesung", selection, api))
      .resolves.toEqual({ chatId: 1, created: false, refreshed: true });
    expect(api.created).toEqual([]);
    expect(api.joined).toEqual([]);
  });

  it("joins an existing main chat", async () => {
    const api = actions();
    await getOrCreateCourseChat([chat({ id: 3 })], "vorlesung", selection, api);
    expect(api.joined).toEqual([3]);
  });

  it("creates the main chat once, even on a double tap", async () => {
    const api = actions();
    const [first, second] = await Promise.all([
      getOrCreateCourseChat([], "labor", selection, api),
      getOrCreateCourseChat([], "labor", selection, api),
    ]);
    expect(first).toEqual({ chatId: 50, created: true, refreshed: true });
    expect(second).toBe(first);
    expect(api.created).toEqual(["[Labor] SWB · AlgoDat"]);
  });

  it("does not take a lab group for the main chat", async () => {
    const api = actions();
    await getOrCreateCourseChat([chat({ name: "[Labor] SWB · AlgoDat · Gruppe A", joined: true })], "labor", selection, api);
    expect(api.created).toEqual(["[Labor] SWB · AlgoDat"]);
  });
});
