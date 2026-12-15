/** @jest-environment node */

import {
  choicesFor,
  currentChoice,
  deniedMessage,
  parseStoredPermissions,
  permissionDecision,
  withChoice,
  type PermissionArea,
} from "./app-permissions";

const none = new Set<PermissionArea>();
const locationSession = new Set<PermissionArea>(["location"]);

describe("permissionDecision", () => {
  it("allows always, refuses denied and asks otherwise", () => {
    expect(permissionDecision("photos", { photos: "always" }, none)).toBe("allowed");
    expect(permissionDecision("files", { files: "denied" }, none)).toBe("denied");
    expect(permissionDecision("microphone", {}, none)).toBe("ask");
  });

  it("allows the location for the running session only", () => {
    expect(permissionDecision("location", {}, locationSession)).toBe("allowed");
    expect(permissionDecision("location", {}, none)).toBe("ask");
    expect(permissionDecision("location", { location: "denied" }, locationSession)).toBe("denied");
  });
});

describe("choices", () => {
  it("offers 'Während der Nutzung' for the location only", () => {
    expect(choicesFor("location")).toEqual(["denied", "once", "session", "always"]);
    expect(choicesFor("photos")).toEqual(["denied", "once", "always"]);
    expect(choicesFor("camera")).toEqual(["denied", "once"]);
  });

  it("shows the current choice", () => {
    expect(currentChoice("files", { files: "always" }, none)).toBe("always");
    expect(currentChoice("location", {}, locationSession)).toBe("session");
    expect(currentChoice("photos", {}, none)).toBe("once");
  });

  it("stores only denied and always", () => {
    expect(withChoice({}, "photos", "always")).toEqual({ photos: "always" });
    expect(withChoice({ photos: "always", files: "denied" }, "photos", "once")).toEqual({ files: "denied" });
    expect(withChoice({ location: "denied" }, "location", "session")).toEqual({});
  });
});

describe("parseStoredPermissions", () => {
  it("keeps only valid entries", () => {
    expect(parseStoredPermissions({ photos: "always", files: "once", location: "denied", x: "always" }))
      .toEqual({ photos: "always", location: "denied" });
    expect(parseStoredPermissions(null)).toEqual({});
  });
});

it("explains where to change a refusal", () => {
  expect(deniedMessage("microphone")).toContain("Profil → Berechtigungen");
});
