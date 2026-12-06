/**
 * Message references (envelope spec section 2): an event id. Same rule as the codec, kept here so
 * storage and services can validate a reference without importing the codec.
 */

const idPattern = /^[A-Za-z0-9-]{8,64}$/;

/** True when the value is a valid message reference. */
export function isReference(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}
