/** @jest-environment node */

import {
  isProgressMissing,
  MAX_PROGRESS_LENGTH,
  parseLearningStatus,
  studyProgramLabel,
  toLearningStatus,
} from "./learning-status";

describe("learning status validation", () => {
  it("treats empty and whitespace-only progress as missing", () => {
    expect(isProgressMissing("")).toBe(true);
    expect(isProgressMissing("   ")).toBe(true);
    expect(isProgressMissing("Kapitel 3")).toBe(false);
  });

  it("returns null while any field is missing", () => {
    expect(toLearningStatus({ studyProgram: null, module: "AlgoDat", progress: "x" })).toBeNull();
    expect(toLearningStatus({ studyProgram: "SWB", module: null, progress: "x" })).toBeNull();
    expect(toLearningStatus({ studyProgram: "SWB", module: "AlgoDat", progress: "  " })).toBeNull();
  });

  it("trims the progress text", () => {
    expect(
      toLearningStatus({ studyProgram: "TIB", module: "Mathe 2", progress: "  Kapitel 3 " }),
    ).toEqual({ studyProgram: "TIB", module: "Mathe 2", progress: "Kapitel 3" });
  });

  it("accepts exactly the maximum length and rejects longer text", () => {
    const max = "a".repeat(MAX_PROGRESS_LENGTH);
    expect(toLearningStatus({ studyProgram: "WKB", module: "Datenbanken", progress: max })?.progress).toBe(max);
    expect(toLearningStatus({ studyProgram: "WKB", module: "Datenbanken", progress: `${max}a` })).toBeNull();
  });

  it("returns the full study program label", () => {
    expect(studyProgramLabel("SWB")).toBe("SWB · Softwaretechnik und Medieninformatik");
  });
});

describe("parseLearningStatus", () => {
  it("accepts a valid stored status", () => {
    const status = { studyProgram: "SWB", module: "Software-Eng.", progress: "Übungsblatt 2" };
    expect(parseLearningStatus(status)).toEqual(status);
  });

  it("accepts a status parsed from the stored JSON string", () => {
    const stored = JSON.stringify({ studyProgram: "TIB", module: "AlgoDat", progress: " Kapitel 1 " });
    expect(parseLearningStatus(JSON.parse(stored))).toEqual({
      studyProgram: "TIB",
      module: "AlgoDat",
      progress: "Kapitel 1",
    });
  });

  it("rejects unknown options and wrong shapes", () => {
    expect(parseLearningStatus(null)).toBeNull();
    expect(parseLearningStatus("SWB")).toBeNull();
    expect(parseLearningStatus({ studyProgram: "XYZ", module: "AlgoDat", progress: "x" })).toBeNull();
    expect(parseLearningStatus({ studyProgram: "SWB", module: "Physik", progress: "x" })).toBeNull();
    expect(parseLearningStatus({ studyProgram: "SWB", module: "AlgoDat", progress: 3 })).toBeNull();
  });

  it("treats a stored value with an invalid shape as no status", () => {
    expect(parseLearningStatus(JSON.parse('{"studyProgram":"nope"}'))).toBeNull();
  });
});
