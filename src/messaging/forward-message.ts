import type { ChatRow } from "../storage/types";
import { buildForwardText } from "../utils/forward-text";

/*
 * Forwarding a message to other chats (ADR-010). The server has no forwarding, so each target
 * gets a new message through the existing outbox (`chatWriter.sendMessage`): strict chats get a
 * `message` event, other chats plain text. Sending, retries and offline behaviour are the
 * existing outbox behaviour.
 */

/** The message that is being forwarded, as the source chat shows it (newest text, no prefix). */
export type ForwardSource = {
  sourceChatId: number;
  /** True for a private group chat or a direct chat. */
  sourceIsPrivate: boolean;
  /** Display name of the original author. */
  author: string;
  /** The current text; a forwarded text keeps its original author. */
  text: string;
};

export type ForwardTarget = { id: number; name: string };

let current: ForwardSource | null = null;

/** Remembers the message for the "Weiterleiten an …" screen. A long text does not fit in a URL. */
export function setForwardSource(source: ForwardSource): void {
  current = source;
}

export function getForwardSource(): ForwardSource | null {
  return current;
}

export function clearForwardSource(): void {
  current = null;
}

/** True when the chat is private: a private group chat or a direct chat. */
export function isPrivateChat(chat: Pick<ChatRow, "visibility" | "directchat">): boolean {
  return chat.directchat || chat.visibility === "private";
}

/** A private message going into a public chat needs a confirmation first. */
export function needsPrivacyConfirm(
  source: Pick<ForwardSource, "sourceIsPrivate">,
  targets: readonly Pick<ChatRow, "visibility" | "directchat">[],
): boolean {
  return source.sourceIsPrivate && targets.some((target) => !isPrivateChat(target));
}

/**
 * Queues the forward in every target chat. One failing target does not stop the others; the
 * failed ones are returned so the screen can offer "Erneut versuchen" for exactly those.
 */
export async function forwardToChats(
  source: Pick<ForwardSource, "author" | "text">,
  targets: readonly ForwardTarget[],
  send: (chatId: number, text: string) => Promise<void>,
): Promise<{ failed: ForwardTarget[] }> {
  const text = buildForwardText(source.author, source.text);
  const failed: ForwardTarget[] = [];
  for (const target of targets) {
    try {
      await send(target.id, text);
    } catch (error) {
      console.warn("Forwarding to one chat failed.", error);
      failed.push(target);
    }
  }
  return { failed };
}
