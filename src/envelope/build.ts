import { decodeText, encodeEvent, validateEvent } from "./codec";
import type { EnvelopeEvent, NewEnvelopeEvent } from "./types";

/**
 * Encodes one event and proves that the result decodes back to the same id and type. The check
 * runs the same codec the projector uses, so a text this function returns is always a valid
 * envelope event. The thrown message never contains the payload or the text.
 */
export function buildEventText(id: string, event: NewEnvelopeEvent): string {
  const envelope: EnvelopeEvent = { id, type: event.type, payload: { ...event.payload } };
  const text = encodeEvent(envelope);
  const decoded = decodeText(text);
  if (!decoded.ok) throw new Error("Invalid envelope event");
  const validated = validateEvent(decoded.event);
  if (!validated.ok || !validated.known) throw new Error("Invalid envelope event");
  if (decoded.event.id !== id || decoded.event.type !== event.type) {
    throw new Error("Invalid envelope event");
  }
  return text;
}
