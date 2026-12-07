import type { TimelineItem } from "../envelope";
import { isReadByAll, unreadMessageCount } from "./read-marker";

describe("isReadByAll", () => {
  test("requires a marker at or beyond the message from every current member", () => {
    expect(isReadByAll({ owner: 8, member: 12 }, 8, ["OWNER", "member"])).toBe(true);
    expect(isReadByAll({ owner: 8, member: 7 }, 8, ["owner", "member"])).toBe(false);
  });

});

describe("unreadMessageCount", () => {
  const message = (patch: Partial<TimelineItem> = {}): TimelineItem => ({
    serverId: 1,
    kind: "message",
    author: "member",
    eventId: "event-0001",
    participation: "verified",
    text: "hello",
    ...patch,
  });

  test("counts only visible incoming messages after the current user's read position", () => {
    expect(unreadMessageCount({
      readMarkers: { owner: 5 },
      timeline: [
        message({ serverId: 5 }),
        message({ serverId: 6 }),
        message({ serverId: 7, deleted: true }),
        message({ serverId: 8, author: "OWNER" }),
        message({ serverId: 9, participation: "outsider" }),
        message({ serverId: 10, kind: "system" }),
      ],
    }, "Owner")).toBe(1);
  });

  test("counts all visible incoming messages when no read position exists", () => {
    expect(unreadMessageCount({
      readMarkers: {},
      timeline: [message({ serverId: 2 }), message({ serverId: 3 })],
    }, "owner")).toBe(2);
  });
});

describe("read-marker roster", () => {
  test("does not count missing or former members and never treats an empty roster as read", () => {
    expect(isReadByAll({ owner: 8, former: 8 }, 8, ["owner"])).toBe(true);
    expect(isReadByAll({ owner: 8 }, 8, [])).toBe(false);
  });
});
