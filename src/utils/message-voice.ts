import { AudioModule, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync } from "expo-audio";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import type { SelectedAttachment } from "@/messaging/messageAttachments";
import { blobBase64 } from "./blob-base64";
import { voiceAttachment, voiceFormat } from "./message-voice-format";

export async function startVoiceRecording(signal: AbortSignal) {
  const permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) throw new Error("Bitte erlaube den Mikrofonzugriff in den Geräteeinstellungen.");
  if (signal.aborted) throw new Error("Die Aufnahme wurde abgebrochen.");
  const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000 };
  const nativeOptions = Platform.select<typeof options.ios | typeof options.android>({
    ios: options.ios,
    android: options.android,
  });
  // Expo exposes this class through its native module at runtime.
  // eslint-disable-next-line import/namespace
  const recorder = new AudioModule.AudioRecorder({ ...options, ...nativeOptions });
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  } catch (issue) {
    recorder.release();
    await setAudioModeAsync({ allowsRecording: false });
    throw issue;
  }
  return async (discard: boolean): Promise<SelectedAttachment | undefined> => {
    try {
      await recorder.stop();
      if (discard) return undefined;
      if (!recorder.uri) throw new Error("Die Aufnahme konnte nicht gelesen werden.");
      return voiceAttachment(await new File(recorder.uri).base64(), "m4a");
    } finally {
      const uri = recorder.uri;
      recorder.release();
      try {
        if (uri) {
          const file = new File(uri);
          if (file.exists) file.delete();
        }
      } finally {
        await setAudioModeAsync({ allowsRecording: false });
      }
    }
  };
}

export async function prepareVoicePlayback(blob: Blob, format: NonNullable<ReturnType<typeof voiceFormat>>) {
  const file = new File(Paths.cache, `voice-${randomUUID()}.${format.extension}`);
  const base64 = await blobBase64(blob);
  await file.write(base64, { encoding: "base64" });
  return {
    uri: file.uri,
    release: () => {
      try {
        if (file.exists) file.delete();
      } catch (issue) {
        console.warn("Could not remove temporary voice playback file", issue);
      }
    },
  };
}
