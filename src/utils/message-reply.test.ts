import { isHorizontalSwipe, swipeOffset } from "./message-reply";

describe("message interaction", () => {
  it("accepts swipes in both horizontal directions and rejects vertical or short movement", () => {
    expect(isHorizontalSwipe(60, 4)).toBe(true);
    expect(isHorizontalSwipe(-60, 4)).toBe(true);
    expect(isHorizontalSwipe(20, 60)).toBe(false);
    expect(isHorizontalSwipe(5, 1)).toBe(false);
    expect(swipeOffset(-100)).toBe(-72);
    expect(swipeOffset(100)).toBe(72);
  });
});
