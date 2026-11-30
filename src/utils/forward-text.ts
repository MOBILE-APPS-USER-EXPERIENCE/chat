/*
 * Forwarded messages: client-side text convention, see docs/adr/adr-010_forward-convention.md.
 *
 *   [fwd:<name of the original author>] <text>
 *
 * The server has no forwarding. A forward is a new, ordinary message in the target chat. This app
 * hides the prefix and shows "↪ Weitergeleitet von <name>" instead; other apps show the prefix as
 * text. The name is only a label, not proof of who wrote the text. Building and parsing the format
 * happens only in this file.
 */

export const FORWARD_PREFIX = "[fwd:";
const FORWARD_PATTERN = /^\[fwd:([^\]\n]{1,60})\] ([\s\S]+)$/;
const MAX_AUTHOR_LENGTH = 60;

export type ParsedForward = { author: string; text: string };

/** A name that fits into the prefix: no "]" or line breaks, at most 60 characters. */
function cleanAuthor(name: string): string {
  const cleaned = name.replace(/[\]\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_AUTHOR_LENGTH).trim();
  return cleaned.length > 0 ? cleaned : "Unbekannt";
}

/** Reads a forwarded message, or returns null for any other text. */
export function parseForwardText(text: string | null | undefined): ParsedForward | null {
  if (!text?.startsWith(FORWARD_PREFIX)) return null;
  const match = FORWARD_PATTERN.exec(text);
  if (!match) return null;
  const body = match[2].trim();
  return body.length > 0 ? { author: match[1].trim(), text: body } : null;
}

/**
 * Builds the text of a forward. Forwarding a forward keeps the original author and never nests
 * the prefix ("[fwd:A] [fwd:B] …").
 */
export function buildForwardText(author: string, text: string): string {
  const already = parseForwardText(text);
  const original = already?.author ?? cleanAuthor(author);
  const body = (already?.text ?? text).trim();
  return `${FORWARD_PREFIX}${original}] ${body}`;
}

/** True for a valid forwarded message. */
export function isForwardedText(text: string | null | undefined): boolean {
  return parseForwardText(text) !== null;
}

/** The text to show: without the prefix for a forward, unchanged otherwise. */
export function forwardDisplayText(text: string | null | undefined): string {
  return parseForwardText(text)?.text ?? text ?? "";
}

/** Only messages with text can be forwarded; deleted or empty ones cannot. */
export function canForwardText(text: string | null | undefined, deleted = false): boolean {
  return !deleted && (text?.trim().length ?? 0) > 0;
}
