import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";

import type { SelectedAttachment } from "@/messaging/messageAttachments";
import { startVoiceRecording } from "@/utils/message-voice";

type StopRecording = Awaited<ReturnType<typeof startVoiceRecording>>;

export function useVoiceDraft(
  enabled: boolean,
  addAttachment: (attachment: SelectedAttachment) => void,
  reportError: (message: string | undefined) => void,
) {
  const [status, setStatus] = useState<"idle" | "starting" | "recording" | "finishing">("idle");
  const active = useRef<AbortController | null>(null);
  const stop = useRef<StopRecording | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    return () => {
      active.current?.abort();
      active.current = null;
      setStatus("idle");
      clearTimeout(timer.current);
      const finish = stop.current;
      stop.current = null;
      // Discard the temporary recording when the composer closes.
      if (finish) void finish(true).catch((issue) => console.warn("Could not discard voice recording", issue));
    };
  }, [enabled]));

  async function finish(discard: boolean) {
    const stopRecording = stop.current;
    const request = active.current;
    if (!stopRecording || !request) return;
    stop.current = null;
    clearTimeout(timer.current);
    setStatus("finishing");
    try {
      const attachment = await stopRecording(discard);
      if (attachment && !request.signal.aborted) addAttachment(attachment);
    } catch (issue) {
      if (!request.signal.aborted) {
        reportError(issue instanceof Error ? issue.message : "Die Aufnahme konnte nicht gespeichert werden.");
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setStatus("idle");
      }
    }
  }

  async function start() {
    if (!enabled || active.current) return;
    const request = new AbortController();
    active.current = request;
    setStatus("starting");
    reportError(undefined);
    try {
      const stopRecording = await startVoiceRecording(request.signal);
      if (request.signal.aborted) {
        await stopRecording(true);
        return;
      }
      stop.current = stopRecording;
      setStatus("recording");
      timer.current = setTimeout(() => void finish(false), 60_000);
    } catch (issue) {
      if (active.current === request) {
        reportError(issue instanceof Error ? issue.message : "Die Aufnahme konnte nicht gestartet werden.");
        active.current = null;
        setStatus("idle");
      }
    }
  }

  return { status, start, finish };
}
