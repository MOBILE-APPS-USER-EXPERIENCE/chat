/**
 * Message references (envelope spec section 2): an event id or `m<digits>` for the legacy row
 * with that server id. Same rule as the codec, kept here so storage and services can validate a
 * reference without importing the codec.
 */

const idPattern = /^[A-Za-z0-9-]{8,64}$/;
const legacyPattern = /^m\d+$/;

/** True when the value is a valid message reference. */
export function isReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (legacyPattern.test(value) || idPattern.test(value))
  );
}

/** The reference of a legacy row with the given server id. */
export function legacyReference(serverId: number): string {
  return `m${serverId}`;
}
