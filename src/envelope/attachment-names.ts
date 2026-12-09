/** Removes path components, control characters, and names reserved on Windows. */
export function safeAttachmentName(value: string, fallback: string): string {
  const cleaned = value.normalize("NFC")
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, "_")
    .trim().replace(/^[. ]+|[. ]+$/g, "");
  if (!cleaned) return fallback;
  const name = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
  if (name.length <= 120) return name;
  const ext = /\.[^.]{1,12}$/.exec(name)?.[0] ?? "";
  const stem = name.slice(0, 120 - ext.length).replace(/[\uD800-\uDBFF]$/u, "");
  return stem + ext;
}
