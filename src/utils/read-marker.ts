export const READ_MARKER_DEBOUNCE_MS = 10_000;

export function isReadByAll(
  readMarkers: Readonly<Record<string, number>>,
  messageServerId: number,
  currentMemberIds: readonly string[],
): boolean {
  return currentMemberIds.length > 0 &&
    currentMemberIds.every((userid) => (readMarkers[userid.toLowerCase()] ?? 0) >= messageServerId);
}
