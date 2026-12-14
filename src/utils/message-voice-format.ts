import { FILE_PREFIX, MAX_FILE_BYTES, base64Size, type SelectedAttachment } from "@/messaging/messageAttachments";

const voiceTypes = { m4a: "audio/mp4", wav: "audio/wav" } as const;
export type VoiceExtension = keyof typeof voiceTypes;

export function voiceFormat(name: string) {
  const extension = /^Sprachnachricht\.(m4a|wav)$/.exec(name)?.[1] as VoiceExtension | undefined;
  return extension ? { extension, mimeType: voiceTypes[extension] } : undefined;
}

export function voiceAttachment(base64: string, extension: VoiceExtension): SelectedAttachment {
  if (!base64) throw new Error("Die Aufnahme ist leer.");
  if (base64Size(base64) > MAX_FILE_BYTES) throw new Error("Die Aufnahme darf höchstens 4 MB groß sein.");
  return { name: `Sprachnachricht.${extension}`, uri: FILE_PREFIX + base64 };
}
