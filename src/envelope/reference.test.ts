import { isReference, legacyReference } from "./reference";

describe("isReference", () => {
  test("accepts event ids and legacy references", () => {
    expect(isReference("3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6071")).toBe(true);
    expect(isReference("abcdefgh")).toBe(true);
    expect(isReference("A1b2C3d4")).toBe(true);
    expect(isReference("m0")).toBe(true);
    expect(isReference("m123456")).toBe(true);
  });

  test("rejects everything else", () => {
    expect(isReference("")).toBe(false);
    expect(isReference("short")).toBe(false);
    expect(isReference("has space")).toBe(false);
    expect(isReference("m")).toBe(false);
    expect(isReference("m12a")).toBe(false);
    expect(isReference("m-1")).toBe(false);
    expect(isReference("a".repeat(65))).toBe(false);
    expect(isReference("bad_underscore")).toBe(false);
    expect(isReference(42)).toBe(false);
    expect(isReference(null)).toBe(false);
    expect(isReference(undefined)).toBe(false);
    expect(isReference({})).toBe(false);
  });
});

describe("legacyReference", () => {
  test("formats the server id as m<digits>", () => {
    expect(legacyReference(0)).toBe("m0");
    expect(legacyReference(17)).toBe("m17");
    expect(isReference(legacyReference(17))).toBe(true);
  });
});
