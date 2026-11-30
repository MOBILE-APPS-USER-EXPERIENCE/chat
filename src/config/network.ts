export const REQUEST_RATE_PER_SECOND = 3;

export const ACCESS_DENIED_BACKOFF_MS = [
  60_000,
  120_000,
  240_000,
  300_000,
] as const;
