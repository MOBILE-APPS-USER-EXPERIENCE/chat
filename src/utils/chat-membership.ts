import type { ChatRow } from "@/storage/types";

export function isActiveChatMember(chat: ChatRow): boolean {
  return chat.joined &&
    chat.goneAt === null &&
    chat.missingSince === null &&
    (chat.role === "owner" || chat.role === "member" || chat.role === "admin");
}
