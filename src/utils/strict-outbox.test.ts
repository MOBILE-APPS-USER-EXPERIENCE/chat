/** @jest-environment node */

import type { PendingEvent } from "../messaging/strictChat";
import { describeOutboxError, describeSendError, failedNonMessageEvents } from "./strict-outbox";

const event = (overrides: Partial<PendingEvent> = {}): PendingEvent => ({
  serverId: 1,
  clientMessageId: "c1",
  eventType: "message",
  status: "pending",
  lastError: null,
  createdAt: 1,
  ...overrides,
});

describe("describeOutboxError", () => {
  test("maps the stored error codes to German texts", () => {
    expect(describeOutboxError("offline")).toBe("Keine Verbindung");
    expect(describeOutboxError("access_denied")).toBe("Zugriff verweigert");
    expect(describeOutboxError("chat_not_found")).toBe("Chat nicht mehr verfügbar");
  });

  test("falls back for unknown codes and for no error", () => {
    expect(describeOutboxError("boom")).toBe("Senden fehlgeschlagen");
    expect(describeOutboxError(null)).toBe("Senden fehlgeschlagen");
  });
});

describe("describeSendError", () => {
  test("names the read-only chat in German", () => {
    expect(describeSendError(new Error("Chat is read-only"))).toBe(
      "Dieser Chat ist schreibgeschützt.",
    );
  });

  test("never passes an English message through", () => {
    expect(describeSendError(new Error("Unknown chat: 42"))).toBe("Senden fehlgeschlagen.");
    expect(describeSendError(new Error("No account storage available"))).toBe(
      "Senden fehlgeschlagen.",
    );
    expect(describeSendError("boom")).toBe("Senden fehlgeschlagen.");
    expect(describeSendError(undefined)).toBe("Senden fehlgeschlagen.");
  });
});

describe("failedNonMessageEvents", () => {
  test("keeps only failed events that are not messages", () => {
    const failed = failedNonMessageEvents([
      event({ serverId: 1, eventType: "message", status: "failed" }),
      event({ serverId: 2, eventType: "reaction", status: "failed" }),
      event({ serverId: 3, eventType: "tag", status: "failed" }),
      event({ serverId: 4, eventType: "reaction", status: "pending" }),
      event({ serverId: 5, eventType: "reaction", status: "sending" }),
      event({ serverId: 6, eventType: null, status: "failed" }),
    ]);
    expect(failed.map((entry) => entry.serverId)).toEqual([2, 3, 6]);
  });

  test("returns an empty list when nothing failed", () => {
    expect(failedNonMessageEvents([])).toEqual([]);
    expect(failedNonMessageEvents([event({ eventType: "reaction" })])).toEqual([]);
  });
});
