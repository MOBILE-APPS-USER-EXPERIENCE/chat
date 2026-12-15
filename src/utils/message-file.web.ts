import { getDocumentAsync } from "expo-document-picker";

import { safeAttachmentName } from "@/envelope";
import { FILE_PREFIX, MAX_FILE_BYTES, type SelectedAttachment } from "@/messaging/messageAttachments";
import { blobBase64 } from "./blob-base64";

export async function pickMessageFile(): Promise<SelectedAttachment | undefined> {
  const result = await getDocumentAsync({ type: "*/*", base64: false });
  if (result.canceled) return undefined;
  const asset = result.assets[0];
  if (!asset) return undefined;
  const file = asset.file;
  if (!file) throw new Error("Die ausgewählte Datei ist nicht verfügbar.");
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("Dateien dürfen höchstens 4 MB groß sein.");
    if (!file.size) throw new Error("Die ausgewählte Datei ist leer.");
    return { name: safeAttachmentName(asset.name, "Datei"), uri: FILE_PREFIX + await blobBase64(file) };
  } finally {
    if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
  }
}

export async function saveMessageFile(
  blob: Blob | string, name: string, type: string | null, isCurrent: () => boolean,
): Promise<boolean> {
  if (!isCurrent()) return false;
  const href = typeof blob === "string"
    ? `data:${type ?? "image/png"};base64,${blob}`
    : URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  try { link.click(); } finally {
    link.remove();
    // Let the browser open the download before revoking its URL.
    if (typeof blob !== "string") setTimeout(() => URL.revokeObjectURL(href), 30_000);
  }
  return true;
}
