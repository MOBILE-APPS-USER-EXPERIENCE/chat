import { readSharedAppearance } from "../utils/appearance";

/**
 * Typed registry of the settings keys (ADR-006 rule 4). Every scalar per-user value is declared
 * here exactly once, together with its client-data class:
 *
 * - `B` personal state (synced later through the personal chat)
 * - `C` device-only
 *
 * The repositories accept only the key types derived from these objects, so a typo or an
 * undeclared key is a compile error instead of a silently stored row.
 */

export const ACCOUNT_SETTINGS = {
  /** Chosen Studiengang + Modul per kind, `{ vorlesung?, labor? }` (ADR-011). */
  course_selection: { class: "B" },
  learning_status: { class: "B" },
  /** In-app permissions, only `denied` / `always` per area (`src/utils/app-permissions.ts`). */
  permissions: { class: "C" },
  /** Last forum score-poll attempt on this device, Unix milliseconds. */
  forum_score_poll: { class: "C" },
} as const;

export const CHAT_SETTINGS = {
  draft: { class: "C" },
  /** "Chat löschen" in this app: hidden on this device only, `{ at: <ms> }`. */
  hidden: { class: "C" },
  /** Left in this app; keeps the chat in the chat list until the user deletes it, `{ at: <ms> }`. */
  left: { class: "C" },
  mute: { class: "B" },
  read_marker: { class: "B" },
  /** Last score-poll attempt for this post chat, Unix milliseconds. */
  forum_score_poll: { class: "C" },
} as const;

export type AccountSettingKey = keyof typeof ACCOUNT_SETTINGS;
export type ChatSettingKey = keyof typeof CHAT_SETTINGS;

export type SystemSettingRegistryEntry = {
  validate: (value: unknown) => boolean;
};

/** Shared settings registered by app code with their accepted values. */
export const SYSTEM_SETTINGS: Readonly<Record<string, SystemSettingRegistryEntry>> = {
  appearance: { validate: (value) => readSharedAppearance(value) !== undefined },
};

export type SystemSettingKey = keyof typeof SYSTEM_SETTINGS | (string & {});

export function validateSystemSetting(key: string, value: unknown): boolean {
  return SYSTEM_SETTINGS[key]?.validate(value) ?? false;
}
