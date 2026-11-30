import { decodeText, validateEvent } from "./codec";
import type { ChatHeader, ChatKind, ProjectionRow } from "./types";

/** The chat fields the upgrade scan needs. */
export type UpgradeChatLike = {
  id: number;
  ownerUserid: string | null;
  directchat: boolean;
};

export type FoundUpgrade = {
  /** The server id of the upgrade row: the strict start. */
  serverId: number;
  header: ChatHeader;
};

function isCompatibleKind(kind: ChatKind, directchat: boolean): boolean {
  return (kind === "direct") === directchat;
}

/**
 * The valid owner upgrade with the lowest server id, or null (ADR-007 section 3).
 *
 * Same validation as the projector: the row must decode, validate, be a `chat.upgrade`, be
 * authored by the owner, and its kind must match the server's `directchat` flag. Chat 0 and
 * chats without an owner can never be upgraded. The result does not depend on row order, so a
 * poll can pass the rows in any order.
 */
export function findUpgrade(
  rows: readonly ProjectionRow[],
  chat: UpgradeChatLike,
): FoundUpgrade | null {
  const owner = chat.ownerUserid?.toLowerCase() ?? null;
  if (chat.id === 0 || owner === null) return null;
  let found: FoundUpgrade | null = null;
  for (const row of rows) {
    if (row.text === null) continue;
    const decoded = decodeText(row.text);
    if (!decoded.ok || decoded.event.type !== "chat.upgrade") continue;
    const valid = validateEvent(decoded.event);
    if (!valid.ok || !valid.known || valid.event.type !== "chat.upgrade") continue;
    if (row.author.toLowerCase() !== owner) continue;
    if (!isCompatibleKind(valid.event.payload.kind, chat.directchat)) continue;
    if (found !== null && row.serverId >= found.serverId) continue;
    found = {
      serverId: row.serverId,
      header: {
        kind: valid.event.payload.kind,
        moderation: valid.event.payload.moderation === true,
      },
    };
  }
  return found;
}
