import type { SystemPurpose } from "../envelope";
import type { ChatSnapshot } from "../storage/types";
import { chatHeader } from "./chat-header";

export type ResolvedSystemChats = Record<SystemPurpose, ChatSnapshot | null>;

/** Selects the lowest-ID valid system chat for each purpose from a server chat snapshot. */
export function resolveSystemChats(chats: readonly ChatSnapshot[]): ResolvedSystemChats {
  const result: ResolvedSystemChats = { admin: null, profiles: null };
  for (const chat of chats) {
    if (chat.id === 0 || chat.directchat) continue;
    const header = chatHeader(chat);
    if (header?.kind !== "system" || header.purpose === undefined) continue;
    const current = result[header.purpose];
    if (current === null || chat.id < current.id) result[header.purpose] = chat;
  }
  return result;
}
