/** @jest-environment node */

import type { PendingEvent } from "../messaging/strictChat";
import type { OutboxRow } from "../storage/types";
import { describeOutboxError, describeSendError, failedNonMessageEvents, outboxKey } from "./strict-outbox";

const event = (overrides: Partial<PendingEvent> = {}): PendingEvent => ({
  serverId: 1,
  clientMessageId: "c1",
  eventType: "message",
  status: "pending",
  lastError: null,
  createdAt: 1,
  ...overrides,
});

const outboxRow = (overrides: Partial<OutboxRow> = {}): OutboxRow => ({
  chatId: 1,
  clientMessageId: "c1",
  text: "cc1.abc",
  important: false,
  photoUri: null,
  fileUri: null,
  position: null,
  status: "pending",
  attempts: 0,
  nextRetryAt: null,
  lastError: null,
  createdAt: 1,
  ...overrides,
});

describe("outboxKey", () => {
  test("is stable for equal rows", () => {
    expect(outboxKey([outboxRow()])).toBe(outboxKey([outboxRow()]));
  });

  test("changes when the text of a row changes", () => {
    const before = outboxKey([outboxRow({ text: "cc1.alt" })]);
    const after = outboxKey([outboxRow({ text: "cc1.neu" })]);
    expect(after).not.toBe(before);
  });

  test("changes with status, attempts and lastError", () => {
    const base = outboxKey([outboxRow()]);
    expect(outboxKey([outboxRow({ status: "failed" })])).not.toBe(base);
    expect(outboxKey([outboxRow({ attempts: 1 })])).not.toBe(base);
    expect(outboxKey([outboxRow({ lastError: "offline" })])).not.toBe(base);
  });

  test("distinguishes a null text from an empty one and keeps the row order", () => {
    expect(outboxKey([outboxRow({ text: null })])).not.toBe(outboxKey([outboxRow({ text: "" })]));
    const first = outboxRow({ clientMessageId: "a" });
    const second = outboxRow({ clientMessageId: "b" });
    expect(outboxKey([first, second])).not.toBe(outboxKey([second, first]));
  });

  test("is empty for no rows", () => {
    expect(outboxKey([])).toBe("");
  });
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

  test("explains a chat that is being upgraded", () => {
    expect(describeSendError(new Error("Chat is upgrading"))).toBe(
      "Der Chat wird gerade in einen strikten Chat umgewandelt. Bitte kurz warten.",
    );
  });
});

describe("failedNonMessageEvents", () => {  test("keeps only failed events that are not messages", () => {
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
