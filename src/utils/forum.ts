import type { ChatRow } from "../storage/types";
import type { ForumPost } from "../envelope";
import { chatKind } from "./chat-header";

export function isForumChat(chat: Pick<ChatRow, "id" | "name" | "directchat">): boolean {
  const kind = chatKind(chat);
  return kind === "forum" || kind === "forum-post";
}

export function selectForums(chats: readonly ChatRow[]): {
  joined: ChatRow[];
  browse: ChatRow[];
} {
  const forums = chats.filter((chat) =>
    chatKind(chat) === "forum" && chat.visibility === "public" &&
    chat.missingSince === null && chat.goneAt === null,
  );
  return {
    joined: forums.filter((chat) => chat.joined),
    browse: forums.filter((chat) => !chat.joined),
  };
}

export function sortForumPosts(posts: readonly ForumPost[]): ForumPost[] {
  return [...posts].sort((a, b) => b.serverId - a.serverId);
}
