import type { ChatRow, MemberRole, ProfileRow } from "../storage/types";
import { STUDY_ROOM_SEPARATOR, parseStudyRoomName, studyRoomTitle } from "./study-room-name";

/*
 * Who may leave or delete a chat, and what the "Chat-Infos" page shows.
 * Rules from docs/openapi.yaml:
 * - `leavechat`: members and invited users; not the owner (461) and not the main chat 0 (464).
 * - `deletechat`: only the owner (460 otherwise). This app never uses the admin key for it.
 */

type ChatAccess = Pick<ChatRow, "id" | "role">;

/** Members may leave. The owner deletes instead; nobody leaves the main chat (id 0). */
export function canLeaveChat(chat: ChatAccess): boolean {
  return chat.id !== 0 && chat.role === "member";
}

/** Only the owner may delete, and never the main chat. */
export function canDeleteChat(chat: ChatAccess): boolean {
  return chat.id !== 0 && chat.role === "owner";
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

/**
 * Description built from a study room name, e.g. "Lernraum · AlgoDat · Stand: Blatt 6".
 * Null for other chats: the server has no description field.
 */
export function chatDescription(name: string): string | null {
  const info = parseStudyRoomName(name);
  if (info === null) return null;
  return [studyRoomTitle(info), info.module, `Stand: ${info.progress}`].join(STUDY_ROOM_SEPARATOR);
}
