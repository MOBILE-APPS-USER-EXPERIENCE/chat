import type { ProjectChatResult, TimelineItem } from "../envelope";

export const READ_MARKER_DEBOUNCE_MS = 10_000;

export function isReadByAll(
  readMarkers: Readonly<Record<string, number>>,
  messageServerId: number,
  currentMemberIds: readonly string[],
): boolean {
  return currentMemberIds.length > 0 &&
    currentMemberIds.every((userid) => (readMarkers[userid.toLowerCase()] ?? 0) >= messageServerId);
}

function isUnreadMessage(
  item: TimelineItem,
  selfUserid: string,
  readThrough: number,
): boolean {
  return item.kind === "message" &&
    item.deleted !== true &&
    item.participation !== "outsider" &&
    item.author.toLowerCase() !== selfUserid &&
    item.serverId > readThrough;
}

export function firstUnreadMessageServerId(
  projection: Pick<ProjectChatResult, "timeline" | "readMarkers">,
  selfUserid: string,
): number | null {
  const self = selfUserid.toLowerCase();
  const readThrough = projection.readMarkers[self] ?? 0;
  return projection.timeline.reduce<number | null>((first, item) => {
    if (!isUnreadMessage(item, self, readThrough)) return first;
    return first === null || item.serverId < first ? item.serverId : first;
  }, null);
}

export function unreadMessageCount(
  projection: Pick<ProjectChatResult, "timeline" | "readMarkers">,
  selfUserid: string,
): number {
  const self = selfUserid.toLowerCase();
  const readThrough = projection.readMarkers[self] ?? 0;
  return projection.timeline.filter((item) =>
    isUnreadMessage(item, self, readThrough)
  ).length;
}
