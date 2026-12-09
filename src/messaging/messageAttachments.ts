import { safeAttachmentName, type AttachmentKind, type TimelineItem } from "../envelope";

export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 1024 * 1024;
export const PNG_PREFIX = "data:image/png;base64,";
export const FILE_PREFIX = "data:application/octet-stream;base64,";

export type SelectedAttachment = { name: string; uri: string };
export type DraftAttachments = Partial<Record<AttachmentKind, SelectedAttachment>>;
export type OutgoingAttachments = { photo?: string; file?: string };

export function photoName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, "");
  return safeAttachmentName(`${stem.trim() || "Bild"}.png`, "Bild.png");
}

export function base64Size(encoded: string): number {
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return Math.floor(encoded.length * 3 / 4) - padding;
}

export function messageSummary(item: Pick<TimelineItem, "text" | "attachments">): string {
  if (item.text?.trim()) return item.text;
  return item.attachments?.map(({ kind, name }) => kind === "photo" ? "Bild" : name).join(", ") ?? "";
}
