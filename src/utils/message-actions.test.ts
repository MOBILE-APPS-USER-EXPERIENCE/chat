/** @jest-environment node */

import type { TimelineItem } from "../envelope";
import {
  canDeleteStrictItem,
  canEditStrictItem,
  deleteTargetOf,
  editTargetOf,
  isEditChange,
} from "./message-actions";

const self = "abcdit01";
const other = "efghit02";

function item(overrides: Partial<TimelineItem> = {}): TimelineItem {
  return {
    serverId: 3,
    kind: "message",
    author: self,
    eventId: "event-msg-0001",
    source: "event",
    participation: "verified",
    text: "Hallo",
    edited: false,
    deleted: false,
    replyTo: null,
    ...overrides,
  };
}

const authority = (overrides: Partial<Parameters<typeof canDeleteStrictItem>[1]> = {}) => ({
  selfUserid: self,
  ownerUserid: other,
  moderation: false,
  ...overrides,
});

describe("canEditStrictItem", () => {
  test("allows the author of a live event message", () => {
    expect(canEditStrictItem(item(), self)).toBe(true);
  });

  test("refuses a forwarded message (ADR-010)", () => {
    expect(canEditStrictItem(item({ text: "[fwd:Anna] Hallo" }), self)).toBe(false);
  });

  test("compares userids case-insensitively and trimmed", () => {
    expect(canEditStrictItem(item({ author: " ABCDIT01 " }), self)).toBe(true);
  });

  test("rejects another author", () => {
    expect(canEditStrictItem(item({ author: other }), self)).toBe(false);
  });

  test("rejects a legacy row, a plain row and a non-message item", () => {
    expect(canEditStrictItem(item({ source: "legacy", eventId: null }), self)).toBe(false);
    expect(canEditStrictItem(item({ source: "plain", eventId: null }), self)).toBe(false);
    expect(canEditStrictItem(item({ kind: "system", eventId: null }), self)).toBe(false);
  });

  test("rejects a deleted message", () => {
    expect(canEditStrictItem(item({ deleted: true }), self)).toBe(false);
  });

  test("rejects a message that is being sent", () => {
    expect(canEditStrictItem(item(), self, { status: "sending" })).toBe(false);
    expect(canEditStrictItem(item(), self, { status: "pending" })).toBe(true);
    expect(canEditStrictItem(item(), self, { status: "failed" })).toBe(true);
  });
});

describe("canDeleteStrictItem", () => {
  test("allows the author of a live event message", () => {
    expect(canDeleteStrictItem(item(), authority())).toBe(true);
  });

  test("allows the owner of a moderated chat to delete another author's message", () => {
    expect(
      canDeleteStrictItem(item({ author: other }), authority({ ownerUserid: self, moderation: true })),
    ).toBe(true);
  });

  test("rejects the owner without moderation", () => {
    expect(
      canDeleteStrictItem(item({ author: other }), authority({ ownerUserid: self, moderation: false })),
    ).toBe(false);
  });

  test("rejects a non-owner with moderation", () => {
    expect(
      canDeleteStrictItem(item({ author: other }), authority({ ownerUserid: other, moderation: true })),
    ).toBe(false);
  });

  test("rejects a chat without an owner", () => {
    expect(
      canDeleteStrictItem(item({ author: other }), authority({ ownerUserid: null, moderation: true })),
    ).toBe(false);
  });

  test("applies the same item rules as edit", () => {
    expect(canDeleteStrictItem(item({ source: "legacy", eventId: null }), authority())).toBe(false);
    expect(canDeleteStrictItem(item({ deleted: true }), authority())).toBe(false);
    expect(canDeleteStrictItem(item(), authority(), { status: "sending" })).toBe(false);
  });
});

describe("isEditChange", () => {
  test("is true only for a non-empty text that differs after trimming", () => {
    expect(isEditChange("alt", "neu")).toBe(true);
    expect(isEditChange("alt", "  neu  ")).toBe(true);
    expect(isEditChange("alt", "alt")).toBe(false);
    expect(isEditChange("alt", "  alt  ")).toBe(false);
    expect(isEditChange("alt", "   ")).toBe(false);
  });
});

describe("editTargetOf", () => {
  test("targets the event of a sent message and keeps its projected text", () => {
    expect(editTargetOf(item(), undefined)).toEqual({
      kind: "event",
      target: "event-msg-0001",
      text: "Hallo",
    });
  });

  test("targets the outbox row of a pending message", () => {
    expect(editTargetOf(item({ text: undefined }), { clientMessageId: "cid-1" })).toEqual({
      kind: "pending",
      clientMessageId: "cid-1",
      text: "",
    });
  });
});

describe("deleteTargetOf", () => {
  test("marks the own message as not moderated", () => {
    expect(deleteTargetOf(item(), undefined, self)).toEqual({
      kind: "event",
      target: "event-msg-0001",
      moderation: false,
    });
  });

  test("marks a foreign message as moderated", () => {
    expect(deleteTargetOf(item({ author: other }), undefined, self)).toEqual({
      kind: "event",
      target: "event-msg-0001",
      moderation: true,
    });
  });

  test("discards a pending message instead of deleting it", () => {
    expect(deleteTargetOf(item(), { clientMessageId: "cid-1" }, self)).toEqual({
      kind: "pending",
      clientMessageId: "cid-1",
    });
  });
});
