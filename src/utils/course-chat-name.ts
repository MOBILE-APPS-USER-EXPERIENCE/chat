import { chatTitle } from "./chat-actions";
import {
  isStudyModule,
  isStudyProgram,
  type StudyModule,
  type StudyProgram,
} from "./learning-status";
import { MAX_CHAT_NAME_LENGTH, STUDY_ROOM_SEPARATOR } from "./study-room-name";
import type { ChatRow } from "../storage/types";

/*
 * Naming convention for lecture and lab chats (ADR-011).
 *
 * The server has no field for degree program or module (docs/openapi.yaml: a chat only has
 * `chatname`), so, like study rooms, everything is encoded in the name of a PUBLIC group chat:
 *
 *   [Vorlesung] <Studiengang> · <Modul>            one main chat per program and module
 *   [Labor] <Studiengang> · <Modul>                one main lab chat per program and module
 *   [Labor] <Studiengang> · <Modul> · <Gruppe>     lab group ("Laborgruppe") of that module
 *
 * This is a CLIENT-SIDE CONVENTION, not a rule the server enforces: anyone can create a chat
 * with any name, and two people can create the same main chat at the same moment. The app then
 * always uses the one with the lowest chat id, so everybody ends up in the same chat.
 */

export type CourseKind = "vorlesung" | "labor";

export const COURSE_PREFIX: Readonly<Record<CourseKind, string>> = {
  vorlesung: "[Vorlesung]",
  labor: "[Labor]",
};

export const MAX_GROUP_NAME_LENGTH = 40;

export type CourseSelection = { studyProgram: StudyProgram; module: StudyModule };

export type CourseChatInfo = CourseSelection & {
  kind: CourseKind;
  /** Name of the lab group, or null for the main chat. Lecture chats never have a group. */
  group: string | null;
};

export function isCourseKind(value: unknown): value is CourseKind {
  return value === "vorlesung" || value === "labor";
}

/** Lab group names are single-line and short; the result may be empty. */
export function cleanGroupName(group: string): string {
  return group.replace(/\s+/g, " ").trim().slice(0, MAX_GROUP_NAME_LENGTH).trim();
}

export function buildCourseChatName(info: CourseChatInfo): string {
  const parts: string[] = [info.studyProgram, info.module];
  const group = info.kind === "labor" && info.group !== null ? cleanGroupName(info.group) : "";
  if (group.length > 0) parts.push(group);
  return `${COURSE_PREFIX[info.kind]} ${parts.join(STUDY_ROOM_SEPARATOR)}`;
}

/** Reads kind, program, module and lab group from a chat name, or null for other chats. */
export function parseCourseChatName(name: string): CourseChatInfo | null {
  const kind = (Object.keys(COURSE_PREFIX) as CourseKind[]).find((candidate) =>
    name.startsWith(`${COURSE_PREFIX[candidate]} `),
  );
  if (kind === undefined) return null;
  const [program, module, ...rest] = name
    .slice(COURSE_PREFIX[kind].length)
    .trim()
    .split(STUDY_ROOM_SEPARATOR)
    .map((part) => part.trim());
  if (!isStudyProgram(program) || !isStudyModule(module)) return null;
  const group = rest.join(STUDY_ROOM_SEPARATOR).trim();
  // Lecture chats have exactly one main chat per module; a lecture name with a group is not ours.
  if (kind === "vorlesung" && group.length > 0) return null;
  return { kind, studyProgram: program, module, group: group.length > 0 ? group : null };
}

/** German validation message for a new lab group name, or null when it can be created. */
export function labGroupInputError(group: string, selection: CourseSelection): string | null {
  const cleaned = cleanGroupName(group);
  if (cleaned.length < 2) return "Der Gruppenname braucht mindestens 2 Zeichen.";
  const name = buildCourseChatName({ kind: "labor", ...selection, group: cleaned });
  if (name.length > MAX_CHAT_NAME_LENGTH) return "Der Gruppenname ist zu lang.";
  return null;
}

/** Chats that can carry the convention: public groups that still exist on the server. */
function courseChatsOf(chats: readonly ChatRow[]): { chat: ChatRow; info: CourseChatInfo }[] {
  const result: { chat: ChatRow; info: CourseChatInfo }[] = [];
  for (const chat of chats) {
    if (
      chat.visibility !== "public" ||
      chat.directchat ||
      chat.id === 0 ||
      chat.missingSince !== null ||
      chat.goneAt !== null
    ) {
      continue;
    }
    // Strict chats keep the envelope header in the raw name; the convention is in the title.
    const info = parseCourseChatName(chatTitle(chat));
    if (info !== null) result.push({ chat, info });
  }
  return result;
}

function sameCourse(info: CourseChatInfo, kind: CourseKind, selection: CourseSelection): boolean {
  return (
    info.kind === kind &&
    info.studyProgram === selection.studyProgram &&
    info.module === selection.module
  );
}

/** The main chat for this kind and selection: the one with the lowest id, or null. */
export function findMainCourseChat(
  chats: readonly ChatRow[],
  kind: CourseKind,
  selection: CourseSelection,
): ChatRow | null {
  let best: ChatRow | null = null;
  for (const { chat, info } of courseChatsOf(chats)) {
    if (info.group !== null || !sameCourse(info, kind, selection)) continue;
    if (best === null || chat.id < best.id) best = chat;
  }
  return best;
}

export type LabGroup = { chat: ChatRow; group: string };

/** Lab groups of one module: joined groups first, then by name. */
export function selectLabGroups(
  chats: readonly ChatRow[],
  selection: CourseSelection,
): LabGroup[] {
  return courseChatsOf(chats)
    .filter(({ info }) => info.group !== null && sameCourse(info, "labor", selection))
    .map(({ chat, info }) => ({ chat, group: info.group ?? "" }))
    .sort((a, b) => {
      if (a.chat.joined !== b.chat.joined) return a.chat.joined ? -1 : 1;
      return a.group.localeCompare(b.group, "de") || a.chat.id - b.chat.id;
    });
}

export type CourseSelections = Partial<Record<CourseKind, CourseSelection>>;

function parseSelection(value: unknown): CourseSelection | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as Record<string, unknown>;
  return isStudyProgram(candidate.studyProgram) && isStudyModule(candidate.module)
    ? { studyProgram: candidate.studyProgram, module: candidate.module }
    : undefined;
}

/** Validates the stored `course_selection` setting; unknown shapes count as "nothing chosen". */
export function parseCourseSelections(value: unknown): CourseSelections {
  if (typeof value !== "object" || value === null) return {};
  const candidate = value as Record<string, unknown>;
  const result: CourseSelections = {};
  const vorlesung = parseSelection(candidate.vorlesung);
  const labor = parseSelection(candidate.labor);
  if (vorlesung) result.vorlesung = vorlesung;
  if (labor) result.labor = labor;
  return result;
}
