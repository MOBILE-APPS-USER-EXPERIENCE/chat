import type { ProjectChatInput } from "../envelope";
import type { ChatRow, MemberRole, RawMessage } from "../storage/types";

/**
 * Builds the pure projection input of a strict chat (ADR-007 section 6) from stored rows.
 * Participants are the current owner and members; invited users are excluded, because the
 * server only reports them as invited and they cannot have posted yet.
 */
export function toProjectionInput(input: {
  chat: ChatRow;
  members: { userid: string; role: MemberRole }[];
  rows: RawMessage[];
  selfUserid: string;
}): ProjectChatInput {
  return {
    chat: {
      id: input.chat.id,
      name: input.chat.name,
      ownerUserid: input.chat.ownerUserid,
      directchat: input.chat.directchat,
      visibility: input.chat.visibility,
    },
    rows: input.rows.map((row) => ({
      serverId: row.id,
      author: row.userid,
      text: row.text,
    })),
    participants: input.members
      .filter((member) => member.role === "owner" || member.role === "member")
      .map((member) => member.userid),
    selfUserid: input.selfUserid,
  };
}
