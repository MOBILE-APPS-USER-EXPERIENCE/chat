import { safeAttachmentName, type MessageAttachment } from "@/envelope";
import { downloadMessageAttachment, downloadMessagePhoto } from "@/messaging/runtime";
import { saveMessageFile } from "./message-file";

export async function saveMessageAttachment(
  accountId: string, attachment: MessageAttachment, isCurrent: () => boolean,
): Promise<boolean> {
  if (!attachment.serverId) throw new Error("Anhang nicht verfügbar.");
  const isPhoto = attachment.kind === "photo";
  const file = isPhoto
    ? await downloadMessagePhoto(accountId, attachment.serverId)
    : await downloadMessageAttachment(accountId, "file", attachment.serverId);
  return saveMessageFile("base64" in file ? file.base64 : file.blob,
    safeAttachmentName(attachment.name, isPhoto ? "Bild.png" : "Datei"), file.contentType, isCurrent);
}
