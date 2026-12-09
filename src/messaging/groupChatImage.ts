import { chatHeaderOf, decodeText } from "../envelope";
import type { ChatRow, RawMessage } from "../storage/types";

type GroupChat = Pick<ChatRow, "id" | "name" | "directchat" | "ownerUserid">;

export function groupImageOwner(chat: GroupChat | null): string | undefined {
  return chat && chatHeaderOf(chat)?.kind === "group" ? chat.ownerUserid?.toLowerCase() : undefined;
}

export function canSetGroupImage(chat: ChatRow | null, userid: string): boolean {
  return chat?.role === "owner" && chat.joined && chat.goneAt === null && chat.missingSince === null &&
    groupImageOwner(chat) === userid.toLowerCase();
}

/** The newest unique owner upload wins. The server row supplies the photo id. */
export function latestGroupImage(rows: readonly RawMessage[], owner: string): string | undefined {
  const seen = new Set<string>();
  let latest: string | undefined;
  for (const row of rows) {
    if (row.userid.toLowerCase() !== owner || !row.photoId || !row.text) continue;
    const result = decodeText(row.text);
    if (!result.ok || result.event.type !== "chat.image" || seen.has(result.event.id)) continue;
    seen.add(result.event.id);
    latest = row.photoId;
  }
  return latest;
}
