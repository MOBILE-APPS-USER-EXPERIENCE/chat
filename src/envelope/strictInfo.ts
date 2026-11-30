import { chatHeaderOf } from "./header";
import type { ChatHeader, StrictUpgrade } from "./types";

/**
 * The chat fields the strict decision needs. `ownerUserid` and `strictUpgrade` are optional only
 * because the storage row does not carry the upgrade yet; a missing value means "no upgrade".
 */
export type StrictChatLike = {
  id: number;
  name: string;
  directchat: boolean;
  ownerUserid?: string | null;
  strictUpgrade?: StrictUpgrade | null;
};

export type StrictInfo = {
  display: string;
  header: ChatHeader;
  /** The server id of the upgrade row, or null when the name header made the chat strict. */
  startServerId: number | null;
};

/**
 * Decides whether a chat is strict and how it starts (ADR-007 section 3). A valid name header
 * always wins over an upgrade event. Otherwise an upgrade makes the chat strict only when the
 * chat has an owner, is not chat 0, and the upgrade kind matches the server's `directchat` flag.
 */
export function strictInfoOf(chat: StrictChatLike): StrictInfo | null {
  const parsed = chatHeaderOf(chat);
  if (parsed !== null) {
    return { display: parsed.display, header: parsed.header, startServerId: null };
  }
  const upgrade = chat.strictUpgrade;
  if (chat.id === 0 || chat.ownerUserid === null || chat.ownerUserid === undefined) return null;
  if (upgrade === null || upgrade === undefined) return null;
  if ((upgrade.kind === "direct") !== chat.directchat) return null;
  return {
    display: chat.name,
    header: { kind: upgrade.kind, moderation: upgrade.moderation },
    startServerId: upgrade.fromId,
  };
}
