import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { Spinner, Text, XStack, YStack } from "tamagui";

import { Button } from "@/components/controls";
import { Mic, Pause, Play } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { downloadMessageAttachment } from "@/messaging/runtime";
import { useSession } from "@/session";
import { describeAuthError } from "@/utils/auth-error";
import { prepareVoicePlayback } from "@/utils/message-voice";
import type { voiceFormat } from "@/utils/message-voice-format";

type Playback = {
  player: ReturnType<typeof createAudioPlayer>;
  release: () => void;
};

function playbackTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export default function MessageVoicePlayer({ id, format }: Readonly<{
  id: string;
  format: NonNullable<ReturnType<typeof voiceFormat>>;
}>) {
  const active = useSession();
  const accountId = active.status === "signed_in" ? active.account.id : undefined;
  const playback = useRef<Playback | null>(null);
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [timing, setTiming] = useState({ position: 0, duration: 0 });
  const [error, setError] = useState<string>();

  useEffect(() => () => {
    request.current?.abort();
    playback.current?.release();
    playback.current = null;
  }, [accountId, id]);

  async function togglePlayback() {
    if (!accountId || request.current) return;
    const currentPlayer = playback.current?.player;
    if (currentPlayer?.playing) {
      currentPlayer.pause();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    try {
      if (currentPlayer) {
        if (currentPlayer.duration > 0 && currentPlayer.currentTime >= currentPlayer.duration) {
          await currentPlayer.seekTo(0);
        }
        if (!controller.signal.aborted) currentPlayer.play();
        return;
      }

      setLoading(true);
      const { blob } = await downloadMessageAttachment(accountId, "file", id);
      if (controller.signal.aborted) return;
      await setAudioModeAsync({ playsInSilentMode: true });
      const source = await prepareVoicePlayback(blob, format);
      if (controller.signal.aborted) {
        source.release();
        return;
      }
      let player: ReturnType<typeof createAudioPlayer>;
      try {
        player = createAudioPlayer(source.uri);
      } catch (issue) {
        source.release();
        throw issue;
      }
      const subscription = player.addListener("playbackStatusUpdate", (status) => {
        setPlaying(status.playing);
        const duration = Number.isFinite(status.duration) ? Math.max(0, status.duration) : 0;
        const position = status.didJustFinish ? duration :
          Number.isFinite(status.currentTime) ? Math.max(0, Math.min(status.currentTime, duration)) : 0;
        setTiming({ position, duration });
        if (status.error) setError("Die Sprachnachricht konnte nicht abgespielt werden.");
      });
      playback.current = {
        player,
        release: () => {
          subscription.remove();
          player.remove();
          source.release();
        },
      };
      player.play();
    } catch (issue) {
      if (!controller.signal.aborted) {
        setError(describeAuthError(issue, "Die Sprachnachricht konnte nicht abgespielt werden."));
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const progress = timing.duration ? Math.round(timing.position / timing.duration * 100) : 0;
  return (
    <YStack w={264} maxW="100%" gap={Spacing.one}>
      <XStack backgroundColor="background" rounded={Spacing.four} p={Spacing.two}
        gap={Spacing.two} minW={0} items="center">
        <Button size="sm" circular w={36} h={36} backgroundColor="accent" disabled={loading || !accountId}
          aria-label={loading ? "Aufnahme wird geladen" : playing ? "Sprachnachricht pausieren" : "Sprachnachricht abspielen"}
          onPress={() => void togglePlayback()}>
          {loading ? <Spinner color="accentContrast" /> : playing
            ? <Pause size={17} color="accentContrast" aria-hidden />
            : <Play size={17} color="accentContrast" aria-hidden />}
        </Button>
        <YStack flex={1} minW={0} gap={Spacing.one}>
          <YStack h={4} rounded={Spacing.one} overflow="hidden" backgroundColor="backgroundSelected"
            role="progressbar" aria-label="Wiedergabefortschritt" aria-valuenow={progress}>
            <YStack h="100%" w={`${progress}%`} backgroundColor="accent" />
          </YStack>
          <Text color="textSecondary" fontSize={FontSize.small}>
            {timing.duration ? `${playbackTime(timing.position)} / ${playbackTime(timing.duration)}` : "Sprachnachricht"}
          </Text>
        </YStack>
        <Mic size={16} color="textSecondary" aria-hidden />
      </XStack>
      {error && <Text role="alert" color="error">{error}</Text>}
    </YStack>
  );
}
