import { useNow } from "@/hooks/use-now";
import { CameraView, useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Button, Input, ScrollView, Spinner, Text, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { buildEventText } from "@/envelope";
import { computeLobbyProof } from "@/envelope/lobby";
import { useChats } from "@/hooks/use-chats";
import {
  getQrChatServerStatus,
  getQrInvites,
  joinQrLobby,
  postQrLobbyEvent,
  syncRuntime,
} from "@/messaging/runtime";
import { useSession } from "@/session";
import { newId } from "@/storage";
import { isActiveChatMember } from "@/utils/chat-membership";
import { parseQrInviteText, QR_INVITE_SCANNER_WAIT_MS, sha256Hex, type QrInvitePayload } from "@/utils/qr-invite";

const cameraStyle = { flex: 1 } as const;

export default function ScanScreen() {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRequested = useRef(false);
  const now = useNow(1000);
  const nowRef = useRef(now);
  const [pastedCode, setPastedCode] = useState("");
  const [pending, setPending] = useState<QrInvitePayload | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const scanned = useRef(false);
  const session = useSession();
  const { chats } = useChats();

  useEffect(() => {
    nowRef.current = now;
  }, [now]);

  useEffect(() => {
    if (cameraRequested.current || cameraPermission?.granted) return;
    if (cameraPermission?.canAskAgain === false) return;
    cameraRequested.current = true;
    void requestCameraPermission();
  }, [cameraPermission?.granted, cameraPermission?.canAskAgain, requestCameraPermission]);

  async function checkCode(text: string): Promise<void> {
    if (scanned.current || busy) return;
    const payload = parseQrInviteText(text);
    if (payload === null) {
      setError("Das ist kein gültiger Einladungs-Code.");
      return;
    }
    if (session.status !== "signed_in" || payload.u !== session.server.url) {
      setError("Dieser Code gehört zu einem anderen Server.");
      return;
    }
    if (chats.some((chat) => chat.id === payload.c && isActiveChatMember(chat))) {
      setError("Du bist bereits Mitglied.");
      return;
    }
    const serverStatus = await getQrChatServerStatus(payload.c);
    if (serverStatus === "member") {
      setError("Du bist bereits Mitglied.");
      return;
    }
    scanned.current = true;
    setError(undefined);
    setPending(payload);
  }

  async function join(): Promise<void> {
    if (pending === null || session.status !== "signed_in") return;
    const joinPayload = pending;
    setBusy(true);
    setError(undefined);
    try {
      await joinQrLobby(joinPayload.l);
      const ownHash = session.account.userHash;
      if (!ownHash) throw new Error("Der eigene Benutzerhash ist nicht verfügbar.");
      const proof = await computeLobbyProof(joinPayload.l, joinPayload.c, joinPayload.n, ownHash, sha256Hex);
      const text = buildEventText(newId(), {
        type: "lobby.join",
        payload: { chat: joinPayload.c, proof },
      });
      await postQrLobbyEvent(joinPayload.l, text);
      setPending(null);
      setWaiting(true);

      const startedAt = nowRef.current;
      const timer = setInterval(() => { void refreshInvites(); }, 3000);
      async function refreshInvites(): Promise<void> {
        if (nowRef.current - startedAt >= QR_INVITE_SCANNER_WAIT_MS) {
          clearInterval(timer);
          setWaiting(false);
          setError("Keine Antwort. Der Code ist abgelaufen oder die App des Owners ist nicht geöffnet.");
          return;
        }
        try {
          const invites = await getQrInvites();
          const invite = invites.find((item) => item.chatid === joinPayload.c);
          if (!invite) return;
          clearInterval(timer);
          await syncRuntime.joinChat(joinPayload.c);
          router.dismissAll();
          router.push({ pathname: "/chat/[chatId]", params: { chatId: String(joinPayload.c) } });
        } catch (issue) {
          if (typeof issue === "object" && issue !== null &&
            "code" in issue && (issue as { code?: unknown }).code === 458) {
            clearInterval(timer);
            setWaiting(false);
            setError("Der Code ist abgelaufen.");
          }
        }
      }
    } catch (issue) {
      if (typeof issue === "object" && issue !== null &&
        "code" in issue && (issue as { code?: unknown }).code === 458) {
        setError("Der Code ist abgelaufen.");
      } else {
        setError(issue instanceof Error ? issue.message : "Der Beitritt konnte nicht gesendet werden.");
      }
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="QR-Code scannen" />
      {waiting ? (
        <YStack flex={1} items="center" justify="center" px={Spacing.four} gap={Spacing.two}>
          <Spinner size="large" color="accent" />
          <Text color="text">Warte auf Bestätigung …</Text>
        </YStack>
      ) : (
        <ScrollView>
          <YStack px={Spacing.four} py={Spacing.four} gap={Spacing.four}>
            {cameraPermission?.granted ? (
              <YStack h={420} overflow="hidden" rounded={Spacing.two}>
                <CameraView
                  style={cameraStyle}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={(result) => { void checkCode(result.data); }}
                />
              </YStack>
            ) : (
              <Text color="textSecondary" text="center">
                Kamera nicht verfügbar. Du kannst den Code unten einfügen.
              </Text>
            )}
            <YStack gap={Spacing.one}>
              <Text color="text" fontWeight="700">Code einfügen</Text>
              <Input value={pastedCode} onChangeText={setPastedCode} placeholder="ccqr1. …" />
              <Button disabled={pastedCode.length === 0} onPress={() => { void checkCode(pastedCode); }}>
                Code prüfen
              </Button>
            </YStack>
            {error && <Text role="alert" color="error" text="center">{error}</Text>}
          </YStack>
        </ScrollView>
      )}
      <ConfirmDialog
        visible={pending !== null}
        title="Chat beitreten?"
        message={pending ? `Chat „${pending.t}“ beitreten? (Name laut Code, nicht geprüft)` : ""}
        confirmLabel="Beitreten"
        destructive={false}
        onConfirm={() => { void join(); }}
        onCancel={() => {
          setPending(null);
          scanned.current = false;
        }}
      />
    </YStack>
  );
}
