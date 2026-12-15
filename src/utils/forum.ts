import type { ChatRow } from "../storage/types";
import type { ForumPost, ProjectChatResult } from "../envelope";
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

export function forumPostBody(projection: ProjectChatResult, ownerUserid: string | null) {
  if (ownerUserid === null) return undefined;
  return projection.timeline.find((item) =>
    item.kind === "message" && item.author.toLowerCase() === ownerUserid.toLowerCase());
}

export function forumPostComments(projection: ProjectChatResult, bodyServerId: number | undefined) {
  return projection.timeline.filter((item) => item.kind !== "system" && item.serverId !== bodyServerId);
}

export function sortForumPosts(
  posts: readonly ForumPost[],
  order: "newest" | "best" = "newest",
  scores: Readonly<Record<number, number>> = {},
): ForumPost[] {
  return [...posts].sort((a, b) => {
    if (order === "best") {
      const left = scores[a.chat];
      const right = scores[b.chat];
      if (left === undefined && right !== undefined) return 1;
      if (right === undefined && left !== undefined) return -1;
      if (left !== undefined && right !== undefined && left !== right) return right - left;
    }
    return b.serverId - a.serverId;
  });
}
