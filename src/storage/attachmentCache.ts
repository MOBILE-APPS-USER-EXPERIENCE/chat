/** Budget counts decoded image bytes; base64 occupies more space in SQLite. */
export const IMAGE_CACHE_BUDGET = 30 * 1024 * 1024;
export const IMAGE_CACHE_TOUCH_INTERVAL = 60_000;

export function attachmentBytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor(base64.length * 3 / 4) - padding;
}
