import type { ChatRow } from "../storage/types";
import { chatTitle, isSystemChat } from "./chat-header";
import { isForumChat } from "./forum";

export function selectUserVisibleChats(chats: readonly ChatRow[]): ChatRow[] {
  return chats.filter((chat) => !isSystemChat(chat) && !isForumChat(chat));
}

export function selectInvitations(chats: readonly ChatRow[]): ChatRow[] {
  return selectUserVisibleChats(chats).filter(
    (chat) =>
      chat.role === "invited" &&
      !chat.joined &&
      chat.missingSince === null,
  );
}

export function selectBrowsableChats(chats: readonly ChatRow[]): ChatRow[] {
  return selectUserVisibleChats(chats).filter(
    (chat) =>
      chat.visibility === "public" &&
      !chat.joined &&
      chat.role !== "invited" &&
      !chat.directchat &&
      chat.id !== 0 &&
      chat.missingSince === null,
  );
}

/**
 * The name a chat is matched by. A strict chat stores its envelope header inside the server-side
 * name, so only the display name part is searchable.
 */
export function searchableChatName(chat: ChatRow): string {
  return chatTitle(chat);
}

export function filterChatsByName(
  chats: readonly ChatRow[],
  query: string,
): ChatRow[] {
  const needle = query.trim().toLowerCase();
  const visibleChats = selectUserVisibleChats(chats);
  if (needle.length === 0) return visibleChats;
  return visibleChats.filter((chat) => searchableChatName(chat).toLowerCase().includes(needle));
}
