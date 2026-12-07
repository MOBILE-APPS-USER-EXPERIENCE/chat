import { decodeBase64Url, encodeBase64Url } from "./base64url";
import type { ChatHeader, ChatKind, SystemPurpose } from "./types";
import { decodeUtf8, encodeUtf8 } from "./utf8";

const headerPattern = /^cc1\.([A-Za-z0-9_-]+)$/;

/** Length limits of the header name, in UTF-16 units (envelope spec section 3). */
export const MIN_CHAT_NAME_LENGTH = 2;
export const MAX_CHAT_NAME_LENGTH = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isChatKind(value: unknown): value is ChatKind {
  return value === "group" || value === "direct" || value === "personal" || value === "system" ||
    value === "study-room";
}

export function isSystemPurpose(value: unknown): value is SystemPurpose {
  return value === "admin" || value === "profiles";
}

/** 2 to 100 units, at least 2 after trimming, no control characters. `<`, `>` and quotes are fine. */
export function isValidChatName(name: unknown): name is string {
  return typeof name === "string" &&
    name.length >= MIN_CHAT_NAME_LENGTH &&
    name.length <= MAX_CHAT_NAME_LENGTH &&
    name.trim().length >= MIN_CHAT_NAME_LENGTH &&
    !hasControlCharacter(name);
}

/** Parses a server chat name as a header, or returns null when it is not one. */
export function parseChatHeader(name: string): ChatHeader | null {
  const match = headerPattern.exec(name);
  if (!match) return null;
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
  if (value.purpose !== undefined && !isSystemPurpose(value.purpose)) return null;
  if (value.kind === "system") {
    if (!isSystemPurpose(value.purpose) || Object.hasOwn(value, "name")) return null;
    return {
      kind: "system",
      moderation: value.moderation === true,
      name: value.purpose,
      purpose: value.purpose,
    };
  }
  if (!isValidChatName(value.name)) return null;
  return value.purpose === undefined
    ? { kind: value.kind, moderation: value.moderation === true, name: value.name }
    : { kind: value.kind, moderation: value.moderation === true, name: value.name, purpose: value.purpose };
}

/**
 * The header of a chat, or null when the chat is not ours (ADR-011). Chat 0 is never ours, and
 * the header kind must match the server's `directchat` flag.
 */
export function chatHeaderOf(chat: {
  id: number;
  name: string;
  directchat: boolean;
}): ChatHeader | null {
  if (chat.id === 0) return null;
  const header = parseChatHeader(chat.name);
  if (header === null) return null;
  return (header.kind === "direct") === chat.directchat ? header : null;
}

/** The server chat name for a header: `cc1.<base64url JSON>`. Throws on an invalid header. */
export function buildChatName(header: ChatHeader): string {
  if (!isChatKind(header.kind) || typeof header.moderation !== "boolean") {
    throw new TypeError("Invalid chat header");
  }
  if (header.purpose !== undefined && !isSystemPurpose(header.purpose)) {
    throw new TypeError("Invalid chat purpose");
  }
  if (header.kind === "system" && !isSystemPurpose(header.purpose)) {
    throw new TypeError("System chat requires a valid purpose");
  }
  if (header.kind !== "system" && !isValidChatName(header.name)) {
    throw new RangeError("Chat name must be 2 to 100 characters without control characters");
  }
  const value = header.kind === "system"
    ? { kind: header.kind, moderation: header.moderation, purpose: header.purpose }
    : header.purpose === undefined
      ? { kind: header.kind, moderation: header.moderation, name: header.name }
      : { kind: header.kind, moderation: header.moderation, name: header.name, purpose: header.purpose };
  const body = encodeBase64Url(encodeUtf8(JSON.stringify(value)));
  return `cc1.${body}`;
}

export function normalizeTag(tag: string): string {
  return tag.trim().normalize("NFC").replace(/\s+/g, " ");
}

export function tagKey(tag: string): string {
  return normalizeTag(tag).toLowerCase();
}
