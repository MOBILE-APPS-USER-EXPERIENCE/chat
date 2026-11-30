import type { ProjectChatResult, TimelineItem } from "../envelope";
import { strictTarget } from "./strict-timeline";

/*
 * Questions and upvotes in study rooms (ADR-009). The projector decides which events count
 * (`projection.questions`, `projection.votes`); this file only shapes them for the UI.
 * This is a client convention, not secure and not enforced by the server.
 */

export type QuestionSummary = {
  /** The reference of the question message (event id or `m<serverId>`). */
  target: string;
  item: TimelineItem;
  votes: number;
  votedBySelf: boolean;
  isOwn: boolean;
};

/** All questions of a chat, most votes first; ties go to the older question. */
export function questionSummaries(
  projection: ProjectChatResult,
  selfUserid: string,
): QuestionSummary[] {
  const self = selfUserid.toLowerCase();
  const items = new Map<string, TimelineItem>();
  for (const item of projection.timeline) {
    if (item.kind === "message") items.set(strictTarget(item), item);
  }
  const summaries: QuestionSummary[] = [];
  for (const target of projection.questions) {
    const item = items.get(target);
    if (item === undefined || item.deleted === true) continue;
    const voters = projection.votes[target] ?? [];
    summaries.push({
      target,
      item,
      votes: voters.length,
      votedBySelf: voters.some((voter) => voter.toLowerCase() === self),
      isOwn: item.author.toLowerCase() === self,
    });
  }
  return summaries.sort((left, right) => right.votes - left.votes || left.item.serverId - right.item.serverId);
}
