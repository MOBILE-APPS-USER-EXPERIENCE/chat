/** @jest-environment node */

import type { ReminderState } from "../envelope";
import {
  addDays,
  atMinutes,
  defaultDue,
  formatCountdown,
  formatDue,
  minutesOfDay,
  pinnedReminder,
  reminderInputError,
  sortReminders,
} from "./lab-reminders";

// Local-time dates, so the tests pass in every time zone.
const now = new Date(2026, 11, 10, 9, 0).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function reminder(rid: string, due: number, done = false): ReminderState {
  return { rid, title: rid, due, note: null, done, createdBy: "a", changedBy: "a" };
}

describe("pinnedReminder", () => {
  it("pins the next open reminder that is not due yet", () => {
    const pinned = pinnedReminder([
      reminder("overdue-1", now - HOUR),
      reminder("later-001", now + 5 * HOUR),
      reminder("next-0001", now + HOUR),
      reminder("done-0001", now + MINUTE, true),
    ], now);
    expect(pinned?.rid).toBe("next-0001");
  });

  it("falls back to the reminder that became due last", () => {
    expect(pinnedReminder([reminder("old-00001", now - 5 * HOUR), reminder("new-00001", now - HOUR)], now)?.rid)
      .toBe("new-00001");
    expect(pinnedReminder([reminder("done-0001", now + HOUR, true)], now)).toBeNull();
  });
});

describe("sortReminders", () => {
  it("lists open ones by due time, then done ones", () => {
    const sorted = sortReminders([
      reminder("done-0001", now - HOUR, true),
      reminder("b-0000001", now + 2 * HOUR),
      reminder("a-0000001", now + HOUR),
    ]);
    expect(sorted.map((entry) => entry.rid)).toEqual(["a-0000001", "b-0000001", "done-0001"]);
  });
});

describe("formatting", () => {
  it("formats the due time with weekday", () => {
    expect(formatDue(new Date(2026, 11, 12, 14, 0).getTime())).toBe("Sa 12.12. 14:00");
  });

  it("formats the countdown", () => {
    expect(formatCountdown(now + 2 * 24 * HOUR + 3 * HOUR, now)).toBe("in 2 T 3 Std");
    expect(formatCountdown(now + 2 * HOUR + 5 * MINUTE, now)).toBe("in 2 Std 5 Min");
    expect(formatCountdown(now + 15 * MINUTE, now)).toBe("in 15 Min");
    expect(formatCountdown(now + 10_000, now)).toBe("jetzt");
    expect(formatCountdown(now - 26 * HOUR, now)).toBe("überfällig seit 1 T 2 Std");
  });
});

describe("date picking", () => {
  it("moves days and minutes in local time", () => {
    const due = atMinutes(now, 14 * 60 + 30);
    expect(minutesOfDay(due)).toBe(14 * 60 + 30);
    expect(new Date(addDays(due, 3)).getDate()).toBe(13);
    expect(minutesOfDay(atMinutes(now, -15))).toBe(23 * 60 + 45);
    expect(defaultDue(now)).toBe(new Date(2026, 11, 11, 12, 0).getTime());
  });
});

describe("reminderInputError", () => {
  const valid = { title: "Abgabe", note: "", due: now + HOUR, isNew: true };
  it("checks title, note and past dates for new reminders", () => {
    expect(reminderInputError(valid, now)).toBeNull();
    expect(reminderInputError({ ...valid, title: "  " }, now)).toBe("Bitte einen Titel eingeben.");
    expect(reminderInputError({ ...valid, note: "x".repeat(301) }, now)).toContain("Notiz");
    expect(reminderInputError({ ...valid, due: now - HOUR }, now)).toBe("Der Termin liegt in der Vergangenheit.");
    expect(reminderInputError({ ...valid, due: now - HOUR, isNew: false }, now)).toBeNull();
  });
});
