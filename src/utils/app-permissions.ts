/*
 * In-app permissions ("Berechtigungen"). They are an app-level gate in front of the system
 * permission: "Nicht erlaubt" never reaches the system dialog, "Immer" still needs the system's
 * own yes once. Only "denied" and "always" are stored (account setting `permissions`, class C);
 * "Nur einmal" is never stored, and "Während der Nutzung" lives only in memory until the app
 * restarts.
 */

export type PermissionArea = "photos" | "location" | "microphone" | "files" | "camera";
export type PermissionChoice = "denied" | "once" | "session" | "always";
export type StoredPermission = "denied" | "always";
export type StoredPermissions = Partial<Record<PermissionArea, StoredPermission>>;
export type PermissionDecision = "allowed" | "denied" | "ask";

export const PERMISSION_AREAS: readonly PermissionArea[] = ["photos", "location", "microphone", "files", "camera"];

export const PERMISSION_INFO: Readonly<Record<PermissionArea, {
  title: string;
  /** Used in "Campus Connect möchte … zugreifen". */
  object: string;
  purpose: string;
}>> = {
  photos: { title: "Galerie / Fotos", object: "auf deine Fotos", purpose: "Bilder im Chat senden" },
  location: { title: "Standort", object: "auf deinen Standort", purpose: "Deinen aktuellen Standort im Chat teilen" },
  microphone: { title: "Mikrofon", object: "auf dein Mikrofon", purpose: "Sprachnachrichten aufnehmen" },
  files: { title: "Dateien", object: "auf deine Dateien", purpose: "Dateien anhängen und herunterladen" },
  camera: { title: "Kamera", object: "auf deine Kamera", purpose: "QR-Codes zum Chat-Beitritt scannen" },
};

export const CHOICE_LABEL: Readonly<Record<PermissionChoice, string>> = {
  denied: "Nicht erlaubt",
  once: "Nur einmal (jedes Mal fragen)",
  session: "Während der Nutzung der App",
  always: "Immer",
};

/** "Während der Nutzung der App" is offered for the location only. */
export function choicesFor(area: PermissionArea): PermissionChoice[] {
  if (area === "location") return ["denied", "once", "session", "always"];
  if (area === "camera") return ["denied", "once"];
  return ["denied", "once", "always"];
}

/** Whether an action may run now, must be refused, or needs the dialog first. */
export function permissionDecision(
  area: PermissionArea,
  stored: StoredPermissions,
  sessionGrants: ReadonlySet<PermissionArea>,
): PermissionDecision {
  if (stored[area] === "always") return "allowed";
  if (stored[area] === "denied") return "denied";
  return area === "location" && sessionGrants.has(area) ? "allowed" : "ask";
}

/** The choice to show in "Profil → Berechtigungen". */
export function currentChoice(
  area: PermissionArea,
  stored: StoredPermissions,
  sessionGrants: ReadonlySet<PermissionArea>,
): PermissionChoice {
  const value = stored[area];
  if (value !== undefined) return value;
  return area === "location" && sessionGrants.has(area) ? "session" : "once";
}

/** The stored value after a choice: only "denied" and "always" are kept. */
export function withChoice(stored: StoredPermissions, area: PermissionArea, choice: PermissionChoice): StoredPermissions {
  const next: StoredPermissions = { ...stored };
  if (choice === "denied" || choice === "always") next[area] = choice;
  else delete next[area];
  return next;
}

/** Validates the stored setting; unknown values count as "ask". */
export function parseStoredPermissions(value: unknown): StoredPermissions {
  if (typeof value !== "object" || value === null) return {};
  const candidate = value as Record<string, unknown>;
  const result: StoredPermissions = {};
  for (const area of PERMISSION_AREAS) {
    const entry = candidate[area];
    if (entry === "denied" || entry === "always") result[area] = entry;
  }
  return result;
}

/** Message when an action is refused because of "Nicht erlaubt". */
export function deniedMessage(area: PermissionArea): string {
  return `Zugriff ${PERMISSION_INFO[area].object} ist nicht erlaubt. Du kannst das unter Profil → Berechtigungen ändern.`;
}
