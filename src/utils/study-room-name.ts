// src_utils_study-room-name.ts
import { isStudyModule, type StudyModule } from "./learning-status";

/*
 * Naming convention for study rooms ("Lernräume").
 *
 * A study room is a strict chat whose header has `kind: "study-room"` (ADR-011). The server has
 * no field for module or progress, so everything is encoded in the header `name`:
 *
 *   Musterprüfung <Nr> · <Modul> · <Stand>   (Musterprüfung optional)
 *   Musterprüfung 3 · AlgoDat · Blatt 6
 *   Mathe 2 · Kapitel 3 · Integrale          (no exam; the Stand may contain " · ")
 *
 * `parseStudyRoomName` only looks at the name. The caller decides by the header kind whether a
 * chat is a study room; the name alone proves nothing.
 */

export const STUDY_ROOM_SEPARATOR = " · ";
export const EXAM_LABEL = "Musterprüfung";
export const MAX_EXAM_NUMBER = 99;

/** Longest header name (envelope spec section 3). Same value as `MAX_CHAT_NAME_LENGTH` in `src/envelope`. */
export const MAX_CHAT_NAME_LENGTH = 100;

export type StudyRoomInfo = {
  /** Number of the sample exam ("Musterprüfung"), or null when the room has none. */
  examNumber: number | null;
  module: StudyModule;
  progress: string;
};

const EXAM_PART = new RegExp(`^${EXAM_LABEL} (\\d{1,2})$`);

/** Parses the number typed into the form, or null when it is not a whole number from 1 to 99. */
export function parseExamNumber(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= MAX_EXAM_NUMBER ? value : null;
}

/** Builds the header name of a study room. */
export function buildStudyRoomName(info: StudyRoomInfo): string {
  const parts: string[] = [info.module, info.progress.trim()];
  if (info.examNumber !== null) parts.unshift(`${EXAM_LABEL} ${info.examNumber}`);
  return parts.join(STUDY_ROOM_SEPARATOR);
}

/** German validation message for the form, or null when a room can be created. */
export function studyRoomInputError(input: {
  examNumber: string;
  module: StudyModule;
  progress: string;
}): string | null {
  const empty = input.examNumber.trim().length === 0;
  const examNumber = empty ? null : parseExamNumber(input.examNumber);
  if (!empty && examNumber === null) {
    return `Bitte eine Nummer von 1 bis ${MAX_EXAM_NUMBER} eingeben oder das Feld leer lassen.`;
  }
  const name = buildStudyRoomName({ examNumber, module: input.module, progress: input.progress });
  if (name.length > MAX_CHAT_NAME_LENGTH) {
    return "Dein Stand ist zu lang für einen Raumnamen. Kürze ihn im Lernstatus.";
  }
  return null;
}

/** Reads exam number, module and progress from a study room name, or null when it does not fit. */
export function parseStudyRoomName(name: string): StudyRoomInfo | null {
  const parts = name.trim().split(STUDY_ROOM_SEPARATOR);
  // The exam part is optional; when present it comes first and is followed by the module.
  const examMatch = EXAM_PART.exec(parts[0]?.trim() ?? "");
  let examNumber: number | null = null;
  if (examMatch) {
    examNumber = parseExamNumber(examMatch[1]);
    if (examNumber === null) return null;
    parts.shift();
  }
  const [modulePart, ...progressParts] = parts;
  const studyModule = modulePart?.trim();
  const progress = progressParts.join(STUDY_ROOM_SEPARATOR).trim();
  if (!isStudyModule(studyModule) || progress.length === 0) return null;
  return { examNumber, module: studyModule, progress };
}

/** Short room title for lists: "Musterprüfung 3", or "Lernraum" when the room has no exam. */
export function studyRoomTitle(info: StudyRoomInfo): string {
  return info.examNumber === null ? "Lernraum" : `${EXAM_LABEL} ${info.examNumber}`;
}

export type StudyRoomKind = "Prüfungsvorbereitung" | "Lernraum";

/** Label for lists: rooms with a sample exam vs. general study rooms; null when the name does not fit. */
export function studyRoomKind(name: string): StudyRoomKind | null {
  const info = parseStudyRoomName(name);
  if (info === null) return null;
  return info.examNumber === null ? "Lernraum" : "Prüfungsvorbereitung";
}

/** Compares two progress texts ignoring case and surrounding whitespace. */
export function isSameProgress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
