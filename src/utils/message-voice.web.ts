import { MAX_FILE_BYTES } from "@/messaging/messageAttachments";
import { blobBase64 } from "./blob-base64";
import { voiceAttachment, voiceFormat } from "./message-voice-format";
import { encodeVoiceWav } from "./voice-wav";

export async function startVoiceRecording(signal: AbortSignal) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Sprachnachrichten benötigen einen unterstützten Browser und HTTPS.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
    throw new Error("Das Mikrofon ist nicht verfügbar. Prüfe die Berechtigung im Browser.");
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    release();
    throw new Error("Die Aufnahme wurde abgebrochen.");
  }
  const chunks: Blob[] = [];
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 });
    recorder.ondataavailable = ({ data }) => chunks.push(data);
    recorder.start();
  } catch (error) {
    release();
    throw error;
  }
  return async (discard: boolean) => {
    try {
      if (recorder.state === "inactive") {
        if (discard) return undefined;
        throw new Error("Die Sprachaufnahme wurde unterbrochen.");
      }
      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
        recorder.onerror = () => reject(new Error("Die Sprachaufnahme wurde unterbrochen."));
        recorder.stop();
      });
      if (discard) return undefined;
      if (blob.size > MAX_FILE_BYTES) throw new Error("Die Aufnahme darf höchstens 4 MB groß sein.");
      if (!blob.size) throw new Error("Die Aufnahme ist leer.");
      const sampleRate = 16_000;
      const decoder = new OfflineAudioContext(1, 1, sampleRate);
      const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
      const wav = encodeVoiceWav(audio.getChannelData(0), sampleRate);
      return voiceAttachment(await blobBase64(new Blob([wav], { type: "audio/wav" })), "wav");
    } finally {
      release();
    }
  };
}

export async function prepareVoicePlayback(blob: Blob, format: NonNullable<ReturnType<typeof voiceFormat>>) {
  const uri = URL.createObjectURL(blob.slice(0, blob.size, format.mimeType));
  return { uri, release: () => URL.revokeObjectURL(uri) };
}
