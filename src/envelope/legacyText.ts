const ENTITY_MAP: Record<string, string> = {
  "&quot;": '"',
  "&#34;": '"',
  "&#39;": "'",
  "&amp;": "&",
};

const ENTITY_RE = new RegExp(Object.keys(ENTITY_MAP).join("|"), "g")

/**
 * The HS server HTML-escapes double and single quotes in message text.
 */
export function decodeLegacyText(text: string): string {
  if (!text.includes("&")) return text; // fast path: nothing to decode
  return text.replace(ENTITY_RE, (entity) => ENTITY_MAP[entity]);
}
