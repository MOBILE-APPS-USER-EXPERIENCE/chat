/** @jest-environment node */

import { buildChatName } from "@/envelope";

import type { ChatRow } from "../storage/types";
import {
  buildCourseChatName,
  findMainCourseChat,
  labGroupInputError,
  parseCourseChatName,
  parseCourseSelections,
  selectLabGroups,
  type CourseSelection,
} from "./course-chat-name";

const algoDat: CourseSelection = { studyProgram: "SWB", module: "AlgoDat" };

function chat(patch: Partial<ChatRow> = {}): ChatRow {
  return {
    id: 1,
    name: "[Vorlesung] SWB · AlgoDat",
    visibility: "public",
    directchat: false,
    role: "none",
    joined: false,
    ownerUserid: "owner",
    firstSeenAt: 1,
    missingSince: null,
    goneAt: null,
    syncedAt: 1,
    polledUpTo: 0,
    lastPolledAt: null,
    ...patch,
  };
}

describe("course chat names", () => {
  it("builds and parses main chats and lab groups", () => {
    const lecture = buildCourseChatName({ kind: "vorlesung", ...algoDat, group: null });
    expect(lecture).toBe("[Vorlesung] SWB · AlgoDat");
    expect(parseCourseChatName(lecture)).toEqual({ kind: "vorlesung", ...algoDat, group: null });

    const group = buildCourseChatName({ kind: "labor", ...algoDat, group: "  Team 3 ·  Versuch 2 " });
    expect(group).toBe("[Labor] SWB · AlgoDat · Team 3 · Versuch 2");
    expect(parseCourseChatName(group)).toEqual({ kind: "labor", ...algoDat, group: "Team 3 · Versuch 2" });
  });

  it("never gives a lecture chat a group", () => {
    expect(buildCourseChatName({ kind: "vorlesung", ...algoDat, group: "A" })).toBe("[Vorlesung] SWB · AlgoDat");
    expect(parseCourseChatName("[Vorlesung] SWB · AlgoDat · Gruppe A")).toBeNull();
  });

  it("ignores other names and unknown programs or modules", () => {
    expect(parseCourseChatName("AlgoDat")).toBeNull();
    expect(parseCourseChatName("[Labor] XYZ · AlgoDat")).toBeNull();
    expect(parseCourseChatName("[Labor] SWB · Kochen")).toBeNull();
    expect(parseCourseChatName("[Lernraum] AlgoDat · Blatt 1")).toBeNull();
  });

  it("validates lab group names", () => {
    expect(labGroupInputError(" A ", algoDat)).toBe("Der Gruppenname braucht mindestens 2 Zeichen.");
    expect(labGroupInputError("Gruppe A", algoDat)).toBeNull();
  });
});

describe("findMainCourseChat", () => {
  it("picks the lowest id so duplicates converge", () => {
    const found = findMainCourseChat(
      [chat({ id: 9 }), chat({ id: 4 }), chat({ id: 2, name: "[Labor] SWB · AlgoDat" })],
      "vorlesung",
      algoDat,
    );
    expect(found?.id).toBe(4);
  });

  it("skips private, direct, gone and foreign chats", () => {
    expect(
      findMainCourseChat(
        [
          chat({ id: 1, visibility: "private" }),
          chat({ id: 2, directchat: true }),
          chat({ id: 3, goneAt: 5 }),
          chat({ id: 4, missingSince: 5 }),
          chat({ id: 5, name: "[Vorlesung] TIB · AlgoDat" }),
        ],
        "vorlesung",
        algoDat,
      ),
    ).toBeNull();
  });

  it("reads the display name of strict chats", () => {
    const name = buildChatName({
      kind: "group",
      moderation: false,
      name: "[Labor] SWB · AlgoDat",
    });
    expect(findMainCourseChat([chat({ id: 7, name })], "labor", algoDat)?.id).toBe(7);
  });
});

describe("selectLabGroups", () => {
  it("lists the groups of one module, joined first", () => {
    const groups = selectLabGroups(
      [
        chat({ id: 1, name: "[Labor] SWB · AlgoDat" }),
        chat({ id: 2, name: "[Labor] SWB · AlgoDat · Gruppe B" }),
        chat({ id: 3, name: "[Labor] SWB · AlgoDat · Gruppe A" }),
        chat({ id: 4, name: "[Labor] SWB · AlgoDat · Gruppe C", joined: true }),
        chat({ id: 5, name: "[Labor] SWB · Datenbanken · Gruppe A" }),
      ],
      algoDat,
    );
    expect(groups.map((entry) => entry.group)).toEqual(["Gruppe C", "Gruppe A", "Gruppe B"]);
  });
});

describe("parseCourseSelections", () => {
  it("keeps valid entries per kind", () => {
    expect(parseCourseSelections({ vorlesung: algoDat, labor: { studyProgram: "X", module: "AlgoDat" } }))
      .toEqual({ vorlesung: algoDat });
    expect(parseCourseSelections(null)).toEqual({});
    expect(parseCourseSelections("x")).toEqual({});
  });
});
