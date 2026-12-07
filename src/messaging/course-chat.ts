import type { ChatRow } from "../storage/types";
import {
  buildCourseChatName,
  findMainCourseChat,
  type CourseKind,
  type CourseSelection,
} from "../utils/course-chat-name";

/*
 * Get-or-create for the main lecture / lab chat of a module (ADR-011). The server has no unique
 * names, so "create once" is only as good as the local chat list: the app reuses the chat with
 * the lowest id, joins it when needed, and creates one only when none is known. Two devices that
 * both create at the same moment get two chats; after the next sync both use the lower id.
 */

export type CourseChatActions = {
  createGroup: (input: { name: string; isPublic: boolean }) => Promise<{ chatId: number; refreshed: boolean }>;
  joinChat: (chatId: number) => Promise<{ refreshed: boolean }>;
};

export type CourseChatResult = { chatId: number; created: boolean; refreshed: boolean };

/** Running requests per chat name, so a double tap on this device never creates two chats. */
const inFlight = new Map<string, Promise<CourseChatResult>>();

export function getOrCreateCourseChat(
  chats: readonly ChatRow[],
  kind: CourseKind,
  selection: CourseSelection,
  actions: CourseChatActions,
): Promise<CourseChatResult> {
  const name = buildCourseChatName({ kind, ...selection, group: null });
  const running = inFlight.get(name);
  if (running) return running;
  const request = (async (): Promise<CourseChatResult> => {
    const existing = findMainCourseChat(chats, kind, selection);
    if (existing !== null) {
      if (existing.joined) return { chatId: existing.id, created: false, refreshed: true };
      const { refreshed } = await actions.joinChat(existing.id);
      return { chatId: existing.id, created: false, refreshed };
    }
    const { chatId, refreshed } = await actions.createGroup({ name, isPublic: true });
    return { chatId, created: true, refreshed };
  })().finally(() => inFlight.delete(name));
  inFlight.set(name, request);
  return request;
}
