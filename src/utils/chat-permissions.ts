import type { ChatRow, MemberRole, ProfileRow } from "../storage/types";
import { chatAccess } from "./chat-access";
import { isSystemChat } from "./chat-header";

/*
 * Who may leave or delete a chat, and what the "Chat-Infos" page shows.
 * - Leave (`leavechat`, docs/openapi.yaml): members only; not the owner (461) and not the main
 *   chat 0 (464), and only while the user is still an active member (`chatAccess`).
 * - Delete in this app means: hide the chat on this device only (chat setting `hidden`,
 *   ADR-006 class C). The server and the other members are not affected, so every chat can be
 *   deleted this way. `deletechat` (delete for everyone) is deliberately not used.
 */

/** Members may leave. The owner deletes instead; nobody leaves the main chat (id 0). */
export function canLeaveChat(chat: ChatRow): boolean {
  return chat.id !== 0 && chat.role === "member" && chatAccess(chat) === "active";
}

/** Every chat can be deleted from this device, also chats already left or deleted on the server. */
export function canDeleteChat(_chat: ChatRow): boolean {
  return true;
}

/** Value of the device-only chat settings `hidden` and `left`. */
export type ChatMark = { at: number };

/** Reads a stored `hidden` / `left` value, or null when it is absent or malformed. */
export function parseChatMark(value: unknown): ChatMark | null {
  if (typeof value !== "object" || value === null) return null;
  const at = (value as { at?: unknown }).at;
  return typeof at === "number" && Number.isFinite(at) ? { at } : null;
}

/**
 * A deleted (hidden) chat stays out of the list until something newer arrives, so no new
 * message is missed: `lastActivityAt` is the chat's activity time from the chat list.
 */
export function isChatHidden(hidden: ChatMark | null, lastActivityAt: number): boolean {
  return hidden !== null && lastActivityAt <= hidden.at;
}

/**
 * The chat list shows chats the user is in, and chats the user left in this app (read-only)
 * until they delete them. Deleted (hidden) chats stay out until something newer arrives.
 */
export function showInChatList(
  chat: ChatRow,
  marks: { left: ChatMark | null; hidden: ChatMark | null },
  lastActivityAt: number,
): boolean {
  return !isSystemChat(chat) &&
    (chat.joined || marks.left !== null) &&
    !isChatHidden(marks.hidden, lastActivityAt);
}

export type ChatMemberView = {
  userid: string;
  name: string;
  initials: string;
  isSelf: boolean;
  isOwner: boolean;
};

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Up to two initials from a name, e.g. "Chris Example" → "CE", "abcdit01" → "A". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0][0], words[words.length - 1][0]] : [words[0]?.[0]];
  return letters.filter(Boolean).join("").toUpperCase() || "?";
}

/**
 * Members for the "Chat-Infos" page: `joined` (me, then the owner, then alphabetical) and
 * `invited` (alphabetical, not joined yet). Names come from the stored profiles.
 */
export function groupChatMembers(
  members: readonly { userid: string; role: MemberRole }[],
  profiles: readonly ProfileRow[],
  selfUserid: string,
): { joined: ChatMemberView[]; invited: ChatMemberView[] } {
  const byUser = new Map(profiles.map((profile) => [profile.userid.toLowerCase(), profile]));
  const views = members.map((member) => {
    const profile = byUser.get(member.userid.toLowerCase());
    const name = profile?.nickname?.trim() || profile?.fullname?.trim() || member.userid;
    return {
      view: {
        userid: member.userid,
        name,
        initials: initialsOf(name),
        isSelf: sameUser(member.userid, selfUserid),
        isOwner: member.role === "owner",
      },
      role: member.role,
    };
  });
  const rank = (view: ChatMemberView) => (view.isSelf ? 0 : view.isOwner ? 1 : 2);
  const byName = (a: ChatMemberView, b: ChatMemberView) =>
    rank(a) - rank(b) || a.name.localeCompare(b.name, "de");
  return {
    joined: views.filter((entry) => entry.role !== "invited").map((entry) => entry.view).sort(byName),
    invited: views.filter((entry) => entry.role === "invited").map((entry) => entry.view).sort(byName),
  };
}

/** "Direktchat", "Öffentlich" or "Privat". */
export function chatKindLabel(chat: Pick<ChatRow, "directchat" | "visibility">): string {
  if (chat.directchat) return "Direktchat";
  return chat.visibility === "public" ? "Öffentlich" : "Privat";
}

/** "1 Mitglied" / "<n> Mitglieder". */
export function memberCountLabel(count: number): string {
  return count === 1 ? "1 Mitglied" : `${count} Mitglieder`;
}
