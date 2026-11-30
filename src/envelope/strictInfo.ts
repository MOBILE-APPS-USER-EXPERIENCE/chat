import { chatHeaderOf } from "./header";
import type { ChatHeader, StrictUpgrade } from "./types";

/**
 * The chat fields the strict decision needs. `ownerUserid` and `strictUpgrade` are required so a
 * caller cannot silently pass a narrowed object and lose the upgrade: a chat without an owner
 * passes `null`, a chat without a stored upgrade passes `null` as well.
 */
export type StrictChatLike = {
  id: number;
  name: string;
  directchat: boolean;
  ownerUserid: string | null;
  strictUpgrade: StrictUpgrade | null;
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
  if (chat.id === 0 || chat.ownerUserid === null) return null;
  if (upgrade === null) return null;
  if ((upgrade.kind === "direct") !== chat.directchat) return null;
  return {
    display: chat.name,
    header: { kind: upgrade.kind, moderation: upgrade.moderation },
    startServerId: upgrade.fromId,
  };
}
