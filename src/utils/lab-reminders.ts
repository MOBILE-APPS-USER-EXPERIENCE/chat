import type { ReminderState } from "../envelope";
import { formatClock } from "./format-date-times";

/*
 * Pure helpers for reminders in lab chats (ADR-013). All times are Unix milliseconds in the
 * device's time zone; the caller passes "now", so nothing here reads the clock.
 */

export const MAX_REMINDER_TITLE = 80;
export const MAX_REMINDER_NOTE = 300;
/** Step of the time picker in minutes. */
export const TIME_STEP_MINUTES = 15;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

/**
 * The reminder for the pinned banner: the next open one that is not due yet, otherwise the open
 * one that became due last. Done reminders are never pinned.
 */
export function pinnedReminder(reminders: readonly ReminderState[], nowMs: number): ReminderState | null {
  const open = reminders.filter((reminder) => !reminder.done);
  const upcoming = open.filter((reminder) => reminder.due >= nowMs).sort((a, b) => a.due - b.due);
  if (upcoming.length > 0) return upcoming[0];
  const overdue = open.sort((a, b) => b.due - a.due);
  return overdue[0] ?? null;
}

/** Open reminders first (by due time), then done ones (newest first). */
export function sortReminders(reminders: readonly ReminderState[]): ReminderState[] {
  return [...reminders].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return a.done ? b.due - a.due : a.due - b.due;
  });
}

/** "Do 12.12. 14:00" */
export function formatDue(due: number): string {
  const date = new Date(due);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${WEEKDAYS[date.getDay()]} ${day}.${month}. ${formatClock(due)}`;
}

function span(ms: number): string {
  if (ms >= DAY) {
    const days = Math.floor(ms / DAY);
    const hours = Math.floor((ms % DAY) / HOUR);
    return hours > 0 ? `${days} T ${hours} Std` : `${days} T`;
  }
  if (ms >= HOUR) {
    const hours = Math.floor(ms / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    return minutes > 0 ? `${hours} Std ${minutes} Min` : `${hours} Std`;
  }
  return `${Math.max(1, Math.floor(ms / MINUTE))} Min`;
}

/** "in 2 T 3 Std", "in 15 Min", "jetzt", "überfällig seit 1 T". */
export function formatCountdown(due: number, nowMs: number): string {
  const left = due - nowMs;
  if (left >= MINUTE) return `in ${span(left)}`;
  if (left > -MINUTE) return "jetzt";
  return `überfällig seit ${span(-left)}`;
}

/** Midnight of the day that contains `ms`, in local time. */
export function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Same time of day, `days` later (handles daylight saving changes). */
export function addDays(ms: number, days: number): number {
  const date = new Date(ms);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** Minutes since midnight, local time. */
export function minutesOfDay(ms: number): number {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
}

/** The given day at `minutes` after midnight; minutes wrap within the day. */
export function atMinutes(dayMs: number, minutes: number): number {
  const wrapped = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const date = new Date(startOfDay(dayMs));
  date.setHours(Math.floor(wrapped / 60), wrapped % 60, 0, 0);
  return date.getTime();
}

/** Default for a new reminder: tomorrow at 12:00. */
export function defaultDue(nowMs: number): number {
  return atMinutes(addDays(nowMs, 1), 12 * 60);
}

/** German validation message for the form, or null when the reminder can be saved. */
export function reminderInputError(input: { title: string; note: string; due: number; isNew: boolean }, nowMs: number): string | null {
  const title = input.title.trim();
  if (title.length === 0) return "Bitte einen Titel eingeben.";
  if (title.length > MAX_REMINDER_TITLE) return `Der Titel darf höchstens ${MAX_REMINDER_TITLE} Zeichen haben.`;
  if (input.note.trim().length > MAX_REMINDER_NOTE) return `Die Notiz darf höchstens ${MAX_REMINDER_NOTE} Zeichen haben.`;
  if (input.isNew && input.due < nowMs) return "Der Termin liegt in der Vergangenheit.";
  return null;
}
