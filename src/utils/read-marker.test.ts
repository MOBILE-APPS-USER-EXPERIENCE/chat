import { isReadByAll } from "./read-marker";

describe("isReadByAll", () => {
  test("requires a marker at or beyond the message from every current member", () => {
    expect(isReadByAll({ owner: 8, member: 12 }, 8, ["OWNER", "member"])).toBe(true);
    expect(isReadByAll({ owner: 8, member: 7 }, 8, ["owner", "member"])).toBe(false);
  });

  test("does not count missing or former members and never treats an empty roster as read", () => {
    expect(isReadByAll({ owner: 8, former: 8 }, 8, ["owner"])).toBe(true);
    expect(isReadByAll({ owner: 8 }, 8, [])).toBe(false);
  });
});
