import type { ChatHeader, ChatKind } from "../envelope";
import { chatHeaderOf } from "../envelope";
import type { ChatRow } from "../storage/types";

type ChatLike = Pick<ChatRow, "id" | "name" | "directchat">;

/** The header of a chat (ADR-011), or null. Every stored chat has one, the sync drops the rest. */
export function chatHeader(chat: ChatLike): ChatHeader | null {
    return chatHeaderOf(chat);
}

/** The readable chat name: the header name, or the raw name as a fallback. */
export function chatTitle(chat: ChatLike): string {
    return chatHeaderOf(chat)?.name ?? chat.name;
}

export function chatKind(chat: ChatLike): ChatKind | null {
    return chatHeaderOf(chat)?.kind ?? null;
}

export function isSystemChat(chat: ChatLike): boolean {
    return chatHeaderOf(chat)?.kind === "system";
}

export function canQrInviteChat(chat: ChatRow, online: boolean): boolean {
    if (!online || chat.role !== "owner" || !chat.joined ||
        chat.goneAt !== null || chat.missingSince !== null) return false;
    const kind = chatHeaderOf(chat)?.kind;
    return kind === "group" || kind === "study-room";
}
