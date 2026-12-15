import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import Header from "@/components/header";
import QrCode from "@/components/qr-code";
import { Spacing } from "@/config/layout";
import { decodeText, validateEvent } from "@/envelope";
import { computeLobbyProof } from "@/envelope/lobby";
import { useChat } from "@/hooks/use-chat";
import { useChatMembers } from "@/hooks/use-chat-members";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { useNow } from "@/hooks/use-now";
import {
  createQrLobby,
  deleteQrLobby,
  getQrLobbyMessages,
  setActiveQrLobbyId,
  syncRuntime,
} from "@/messaging/runtime";
import { createForegroundSignal } from "@/messaging/runtime/foregroundSignal";
import { useSession } from "@/session";
import { chatTitle } from "@/utils/chat-actions";
import {
  buildQrInviteText,
  createQrNonce,
  QR_INVITE_GRACE_MS,
  QR_INVITE_MAX_INVITES,
  QR_INVITE_POLL_MS,
  QR_INVITE_TTL_MS,
  sha256Hex,
  clipQrChatName,
  type QrInvitePayload,
} from "@/utils/qr-invite";
import { keepQrScreenAwake } from "@/utils/qr-screen-native";

type HandledRequest = { userHash: string; nick: string; status: "invited" | "failed" };

export default function QrInviteScreen() {
  const { chatId: param } = useLocalSearchParams<{ chatId: string }>();
  const chatId = Number(param);
  const { chat, loading } = useChat(chatId);
  const { members } = useChatMembers(chatId);
  const session = useSession();
  const syncStatus = useSyncStatus();
  const [payload, setPayload] = useState<QrInvitePayload | null>(null);
  const [handled, setHandled] = useState<HandledRequest[]>([]);
  const [error, setError] = useState<string>();
  const [remaining, setRemaining] = useState(Math.ceil(QR_INVITE_TTL_MS / 1000));
  const [ended, setEnded] = useState(false);
  const [graceRemaining, setGraceRemaining] = useState(Math.ceil(QR_INVITE_GRACE_MS / 1000));
  const now = useNow(1000);
  const nowRef = useRef(now);
  const handledHashes = useRef(new Set<string>());
  const inviteCount = useRef(0);
  const lastSeenId = useRef(0);
  const lobbyId = useRef<number | null>(null);
  const nonce = useRef<string | null>(null);
  const startedAt = useRef<number | null>(null);
  const graceDeadline = useRef<number | null>(null);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanupStarted = useRef(false);

  const name = chat ? chatTitle(chat) : "";
  const serverUrl = session.status === "signed_in" ? session.server.url : undefined;

  useEffect(() => {
    nowRef.current = now;
  }, [now]);

  const cleanupLobby = useCallback(async (): Promise<void> => {
    const id = lobbyId.current;
    if (id === null) return;
    if (cleanupStarted.current) return;
    try {
      await deleteQrLobby(id);
      cleanupStarted.current = true;
    } catch (issue) {
      console.warn("QR lobby cleanup failed.", issue);
    }
  }, []);

  const startGrace = useCallback((): void => {
    if (graceDeadline.current !== null) return;
    graceDeadline.current = nowRef.current + QR_INVITE_GRACE_MS;
    setGraceRemaining(Math.ceil(QR_INVITE_GRACE_MS / 1000));
    graceTimer.current = setTimeout(() => { void cleanupLobby(); }, QR_INVITE_GRACE_MS);
  }, [cleanupLobby]);

  const endNow = useCallback((): void => {
    if (graceDeadline.current === null) setEnded(true);
    setRemaining(0);
    startGrace();
  }, [startGrace]);

  useEffect(() => {
    let disposed = false;
    let restoreAwake: (() => Promise<void>) | null = null;

    void keepQrScreenAwake()
      .then((restore) => {
        if (disposed) void restore();
        else restoreAwake = restore;
      })
      .catch((issue) => console.warn("QR screen wake setup failed.", issue));

    return () => {
      disposed = true;
      startGrace();
      if (restoreAwake) void restoreAwake();
    };
  }, [startGrace]);

  useEffect(() => {
    if (loading || chat === null || serverUrl === undefined) return;
    if (syncStatus.status === "offline") {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const id = await createQrLobby();
        if (cancelled) {
          await deleteQrLobby(id);
          return;
        }
        lobbyId.current = id;
        setActiveQrLobbyId(id);
        const randomNonce = await createQrNonce();
        nonce.current = randomNonce;
        startedAt.current = nowRef.current;
        setPayload({
          l: id,
          c: chatId,
          n: randomNonce,
          u: serverUrl,
          t: clipQrChatName(name),
        });
      } catch (issue) {
        if (!cancelled) setError(issue instanceof Error ? issue.message : "Der Einladungs-Code konnte nicht erstellt werden.");
      }
    })();
    return () => { cancelled = true; };
  }, [loading, chat, serverUrl, syncStatus.status, chatId, name]);

  useEffect(() => {
    const countdown = setInterval(() => {
      if (startedAt.current === null) return;
      const elapsed = nowRef.current - startedAt.current;
      const left = Math.max(0, Math.ceil((QR_INVITE_TTL_MS - elapsed) / 1000));
      setRemaining(left);
      if (graceDeadline.current !== null) {
        setGraceRemaining(Math.max(0, Math.ceil((graceDeadline.current - nowRef.current) / 1000)));
      }
      if (elapsed >= QR_INVITE_TTL_MS) endNow();
    }, 1000);
    return () => clearInterval(countdown);
  }, [endNow]);

  useEffect(() => {
    const signal = createForegroundSignal();
    const unsubscribe = signal.subscribe(() => {
      if (!signal.isForeground()) {
        endNow();
      } else if (graceDeadline.current !== null && nowRef.current >= graceDeadline.current) {
        void cleanupLobby();
      }
    });
    if (!signal.isForeground()) endNow();
    return unsubscribe;
  }, [endNow, cleanupLobby]);

  useEffect(() => {
    if (payload === null) return;
    let cancelled = false;
    const poll = async () => {
      if (lobbyId.current === null || nonce.current === null || graceDeadline.current !== null &&
          nowRef.current >= graceDeadline.current) return;
      try {
        const rows = await getQrLobbyMessages(lobbyId.current, lastSeenId.current);
        for (const row of rows) {
          lastSeenId.current = Math.max(lastSeenId.current, row.id);
          if (cancelled) return;
          const decoded = decodeText(row.text ?? "");
          if (!decoded.ok) continue;
          const validated = validateEvent(decoded.event);
          if (!validated.ok || !validated.known || validated.event.type !== "lobby.join") continue;
          const lobbyPayload = validated.event.payload;
          if (lobbyPayload.chat !== chatId || !row.userhash) continue;
          const hash = row.userhash.toLowerCase();
          const selfHash = session.status === "signed_in"
            ? session.account.userHash?.toLowerCase()
            : undefined;
          if (selfHash !== undefined && hash === selfHash) continue;
          if (handledHashes.current.has(hash) || inviteCount.current >= QR_INVITE_MAX_INVITES) continue;
          if (members.some((member) => member.userid.toLowerCase() === hash)) continue;
          const proof = await computeLobbyProof(lobbyId.current, chatId, nonce.current, row.userhash, sha256Hex);
          if (proof !== lobbyPayload.proof) continue;
          handledHashes.current.add(hash);
          inviteCount.current += 1;
          try {
            await syncRuntime.inviteToChat(chatId, row.userhash);
            setHandled((current) => [{ userHash: hash, nick: row.usernick || hash, status: "invited" }, ...current]);
          } catch (issue) {
            console.warn("QR invite failed.", issue);
            setHandled((current) => [{ userHash: hash, nick: row.usernick || hash, status: "failed" }, ...current]);
          }
        }
      } catch (issue) {
        console.warn("QR lobby poll failed.", issue);
      }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, QR_INVITE_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [payload, chatId, members, session]);

  const qrText = useMemo(() => payload === null ? null : buildQrInviteText(payload), [payload]);

  if (syncStatus.status === "offline") {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="QR-Code einladen" />
        <YStack flex={1} items="center" justify="center" px={Spacing.four}>
          <Text color="textSecondary" text="center">Der Einladungs-Code ist offline nicht verfügbar.</Text>
        </YStack>
      </YStack>
    );
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="QR-Code einladen" />
      <ScrollView>
        <YStack px={Spacing.four} py={Spacing.four} gap={Spacing.four} items="center">
          {ended ? (
            <YStack h={260} w="100%" items="center" justify="center" backgroundColor="backgroundElement">
              <Text color="textSecondary" fontWeight="700">Einladung beendet</Text>
            </YStack>
          ) : qrText === null ? (
            <Spinner size="large" color="accent" />
          ) : (
            <QrCode value={qrText} />
          )}
          <YStack items="center" gap={Spacing.one}>
            <Text color="text" fontWeight="700">{name}</Text>
            <Text color="textSecondary">
              {ended
                ? `Beendet · Abbau in ${graceRemaining} s`
                : `${remaining}s`}
            </Text>
          </YStack>
          <Text color="textSecondary" text="center">
            Jeder, der diesen Code sieht, kann beitreten, solange er angezeigt wird. Der Code kann fotografiert oder weitergegeben werden.
          </Text>
          {error && <Text role="alert" color="error" text="center">{error}</Text>}
          <YStack w="100%" gap={Spacing.one}>
            <Text color="text" fontWeight="700">Beitrittsanfragen</Text>
            {handled.length === 0 ? (
              <Text color="textSecondary">Noch keine Anfragen.</Text>
            ) : handled.map((request) => (
              <XStack key={request.userHash} justify="space-between">
                <Text color="text">{request.nick}</Text>
                <Text color={request.status === "invited" ? "accent" : "error"}>
                  {request.status === "invited" ? "eingeladen" : "fehlgeschlagen"}
                </Text>
              </XStack>
            ))}
          </YStack>
          <Button backgroundColor="error" color="errorText" disabled={ended} onPress={endNow}>
            {ended ? "Code beendet" : "Code beenden"}
          </Button>
        </YStack>
      </ScrollView>
    </YStack>
  );
}
