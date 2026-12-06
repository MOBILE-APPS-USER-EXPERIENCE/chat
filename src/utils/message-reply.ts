export const SWIPE_START = 10;
export const SWIPE_REPLY = 56;

export function isHorizontalSwipe(dx: number, dy: number) {
  return Math.abs(dx) >= SWIPE_START && Math.abs(dx) > Math.abs(dy) * 1.25;
}

export function swipeOffset(dx: number) {
  return Math.max(-72, Math.min(72, dx));
}
