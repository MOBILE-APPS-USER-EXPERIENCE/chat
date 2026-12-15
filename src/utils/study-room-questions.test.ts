/** @jest-environment node */

import type { ProjectChatResult, TimelineItem } from "../envelope";
import { questionSummaries } from "./study-room-questions";

function item(serverId: number, author: string, patch: Partial<TimelineItem> = {}): TimelineItem {
  return {
    serverId,
    kind: "message",
    author,
    eventId: `event-${String(serverId).padStart(8, "0")}`,
    participation: "verified",
    text: `Frage ${serverId}`,
    ...patch,
  };
}

function projection(patch: Partial<ProjectChatResult>): ProjectChatResult {
  return {
    header: { kind: "group", moderation: false, name: "Test" },
    displayName: "[Lernraum] AlgoDat · Blatt 3",
    timeline: [],
    forumPosts: [],
    reactions: {},
    readMarkers: {},
    tags: {},
    questions: [],
    votes: {},
    reminders: [],
    preferences: {},
    admins: [],
    settings: {},
    userMetadata: {},
    counters: { undecodable: 0, newerVersion: 0, unknownType: 0, rejected: 0, duplicates: 0, plain: 0 },
    ...patch,
  };
}

describe("questionSummaries", () => {
  it("sorts by votes, ties by the older question, and marks own questions and own votes", () => {
    const result = questionSummaries(projection({
      timeline: [item(1, "anna"), item(2, "ben"), item(3, "cara")],
      questions: ["event-00000001", "event-00000002", "event-00000003"],
      votes: { "event-00000003": ["anna", "ben"], "event-00000001": ["ben"], "event-00000002": ["anna"] },
    }), "ANNA");
    expect(result.map((q) => [q.item.serverId, q.votes])).toEqual([[3, 2], [1, 1], [2, 1]]);
    expect(result[0].votedBySelf).toBe(true);
    expect(result[1]).toMatchObject({ isOwn: true, votedBySelf: false });
  });

  it("skips deleted and unknown targets", () => {
    const result = questionSummaries(projection({
      timeline: [item(1, "anna", { deleted: true })],
      questions: ["event-00000001", "m99"],
    }), "anna");
    expect(result).toEqual([]);
  });
});
