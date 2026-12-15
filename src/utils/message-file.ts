import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";

import { safeAttachmentName } from "@/envelope";
import { base64Size, FILE_PREFIX, MAX_FILE_BYTES, type SelectedAttachment } from "@/messaging/messageAttachments";
import { blobBase64 } from "./blob-base64";

export async function pickMessageFile(): Promise<SelectedAttachment | undefined> {
  const result = await getDocumentAsync({ copyToCacheDirectory: true, type: "*/*" });
  if (result.canceled) return undefined;
  const asset = result.assets[0];
  if (!asset) return undefined;
  const file = new File(asset.uri);
  try {
    if ((asset.size ?? file.size) > MAX_FILE_BYTES) throw new Error("Dateien dürfen höchstens 4 MB groß sein.");
    const base64 = await file.base64();
    if (base64Size(base64) > MAX_FILE_BYTES) throw new Error("Dateien dürfen höchstens 4 MB groß sein.");
    if (!base64) throw new Error("Die ausgewählte Datei ist leer.");
    return { name: safeAttachmentName(asset.name, "Datei"), uri: FILE_PREFIX + base64 };
  } finally {
    // Both native pickers place the copied file in this app-private cache directory.
    const cache = new Directory(Paths.cache, "DocumentPicker").uri.replace(/\/$/, "") + "/";
    if (file.uri.startsWith(cache)) {
      try { file.delete(); } catch { /* The OS can reclaim the temporary cache copy later. */ }
    }
  }
}

export async function saveMessageFile(
  blob: Blob | string, name: string, type: string | null, isCurrent: () => boolean,
): Promise<boolean> {
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (issue) {
    if (issue instanceof Error && /cancel(?:l)?ed/i.test(issue.message)) return false;
    throw issue;
  }
  const base64 = typeof blob === "string" ? blob : await blobBase64(blob);
  if (!isCurrent()) return false;
  const names = new Set(directory.list().map((entry) => entry.name.toLowerCase()));
  const suffix = /\.[^.]{1,12}$/.exec(name)?.[0] ?? "";
  const stem = name.slice(0, name.length - suffix.length);
  let filename = name;
  for (let index = 2; names.has(filename.toLowerCase()); index += 1) filename = `${stem} (${index})${suffix}`;
  const destination = directory.createFile(filename, type?.split(";")[0] ?? "application/octet-stream");
  try {
    await destination.write(base64, { encoding: "base64" });
  } catch (error) {
    try { destination.delete(); } catch { /* The original save error is reported to the user. */ }
    throw error;
  }
  return true;
}
