import { decodeBase64Url, encodeBase64Url } from "./base64url";
import { decodeUtf8, encodeUtf8 } from "./utf8";
import type { ChatHeader, ChatKind } from "./types";

const headerPattern = /^\[cc1\.([A-Za-z0-9_-]+)\] ([\s\S]+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidDisplayName(display: string): boolean {
  return display.length >= 2 && display.length <= 100 && !/[<>]/.test(display);
}

function isChatKind(value: unknown): value is ChatKind {
  return value === "group" || value === "direct" || value === "personal" || value === "system";
}

export function parseChatHeader(name: string): { display: string; header: ChatHeader } | null {
  const match = headerPattern.exec(name);
  if (!match || !isValidDisplayName(match[2])) return null;
  const bytes = decodeBase64Url(match[1]);
  if (bytes === null) return null;
  const json = decodeUtf8(bytes);
  if (json === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(value) || !isChatKind(value.kind)) return null;
  return {
    display: match[2],
    header: { kind: value.kind, moderation: value.moderation === true },
  };
}

/**
 * The header of a chat, or null when the chat is foreign (ADR-007 section 3). Chat 0 is never
 * strict, and the header kind must match the server's `directchat` flag.
 */
export function chatHeaderOf(chat: {
  id: number;
  name: string;
  directchat: boolean;
}): { display: string; header: ChatHeader } | null {
  if (chat.id === 0) return null;
  const parsed = parseChatHeader(chat.name);
  if (parsed === null) return null;
  const direct = parsed.header.kind === "direct";
  return direct === chat.directchat ? parsed : null;
}

export function buildChatName(display: string, header: ChatHeader): string {
  if (!isValidDisplayName(display)) {
    throw new RangeError("Display name must be 2 to 100 characters and contain neither < nor >");
  }
  if (!isChatKind(header.kind) || (typeof header.moderation !== "boolean")) {
    throw new TypeError("Invalid chat header");
  }
  const body = encodeBase64Url(encodeUtf8(JSON.stringify({ kind: header.kind, moderation: header.moderation })));
  return `[cc1.${body}] ${display}`;
}

export function normalizeTag(tag: string): string {
  return tag.trim().normalize("NFC").replace(/\s+/g, " ");
}

export function tagKey(tag: string): string {
  return normalizeTag(tag).toLowerCase();
}
