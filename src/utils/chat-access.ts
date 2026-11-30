import type { ChatRow } from "@/storage/types";

export type ChatAccess = "active" | "removed" | "deleted";

export function chatAccess(chat: ChatRow): ChatAccess {
  if (chat.goneAt !== null) return "deleted";
  if (!chat.joined || chat.missingSince !== null) return "removed";
  return "active";
}
