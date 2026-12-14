import { useEffect, useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { Text, YStack } from "tamagui";

import { Button } from "@/components/controls";
import MessageVoicePlayer from "@/components/message-voice-player";
import PermissionDialog from "@/components/permission-dialog";
import { Spacing } from "@/config/layout";
import { safeAttachmentName, type MessageAttachment as Attachment } from "@/envelope";
import { usePermissionGate } from "@/hooks/use-app-permissions";
import { useSharedPhoto } from "@/hooks/use-shared-images";
import { AccessDeniedError } from "@/messaging/errors";
import { downloadMessageAttachment } from "@/messaging/runtime";
import { session, useSession } from "@/session";
import { deniedMessage } from "@/utils/app-permissions";
import { ACCESS_DENIED_MESSAGE, describeAuthError } from "@/utils/auth-error";
import { saveMessageFile } from "@/utils/message-file";
import { voiceFormat } from "@/utils/message-voice-format";

const MAX_PHOTO_HEIGHT = 480;
const photoStyle: ImageStyle = { width: "100%", height: "100%" };

function MessagePhoto({ uri }: Readonly<{ uri: string }>) {
  const [aspectRatio, setAspectRatio] = useState(4 / 3);
  const [availableWidth, setAvailableWidth] = useState(0);

  useEffect(() => {
    let active = true;
    Image.getSize(uri, (width, height) => {
      if (active && width > 0 && height > 0) setAspectRatio(width / height);
    }, () => {
      // Keep the default aspect ratio if the image dimensions cannot be read.
    });
    return () => { active = false; };
  }, [uri]);

  const width = Math.min(availableWidth, MAX_PHOTO_HEIGHT * aspectRatio);
  return (
    <YStack w="100%" onLayout={({ nativeEvent }) => setAvailableWidth(nativeEvent.layout.width)}>
      <YStack w={width || "100%"} aspectRatio={aspectRatio} rounded={Spacing.two} overflow="hidden">
        <Image accessibilityLabel="Bildanhang" source={{ uri }} resizeMode="contain" style={photoStyle} />
      </YStack>
    </YStack>
  );
}

export default function MessageAttachment({ attachment, pending }: Readonly<{
  attachment: Attachment;
  pending: boolean;
}>) {
  const id = attachment.serverId;
  const isPhoto = attachment.kind === "photo";
  const voice = !isPhoto ? voiceFormat(attachment.name) : undefined;
  const image = useSharedPhoto(isPhoto ? id : undefined);
  return (
    <YStack gap={Spacing.one} py={Spacing.one} minW={0} items="flex-start">
      {image && <MessagePhoto key={image} uri={image} />}
      {!isPhoto && (!voice || !id) && <Text color="text" numberOfLines={2}>{voice ? "Sprachnachricht" : attachment.name}</Text>}
      {id && voice && <MessageVoicePlayer key={id} id={id} format={voice} />}
      {!id && !pending && <Text color="textSecondary">Anhang nicht verfügbar</Text>}
    </YStack>
  );
}

export function SaveMessageAttachment({ attachment }: Readonly<{ attachment: Attachment }>) {
  const active = useSession();
  const id = attachment.serverId;
  const isPhoto = attachment.kind === "photo";
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const permissionGate = usePermissionGate();

  async function download() {
    if (!id || saving || active.status !== "signed_in") return;
    // Saving to the device counts as "Dateien" (Profil → Berechtigungen).
    setError(undefined);
    const permission = await permissionGate.request("files");
    if (permission === "denied") setError(deniedMessage("files"));
    if (permission !== "allowed") return;
    const accountId = active.account.id;
    const isCurrent = () => {
      const current = session.getState();
      return current.status === "signed_in" && current.account.id === accountId;
    };
    setSaving(true);
    setSaved(false);
    setError(undefined);
    try {
      const file = await downloadMessageAttachment(accountId, attachment.kind, id);
      setSaved(await saveMessageFile(file.blob, safeAttachmentName(attachment.name, isPhoto ? "Bild.png" : "Datei"),
        file.contentType, isCurrent));
    } catch (issue) {
      setError(issue instanceof AccessDeniedError ? ACCESS_DENIED_MESSAGE :
        describeAuthError(issue, "Der Anhang konnte nicht gespeichert werden."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <YStack gap={Spacing.one}>
      {id && (
        <Button size="sm" variant="quiet" self="flex-start" disabled={saving}
          aria-label={isPhoto ? "Bild speichern" : `${attachment.name} speichern`} onPress={() => void download()}>
          {saving ? "Wird heruntergeladen …" : isPhoto ? "Bild speichern" : "Datei speichern"}
        </Button>
      )}
      {error && <Text role="alert" color="error">{error}</Text>}
      {saved && <Text role="status" color="textSecondary">Datei zum Speichern übergeben.</Text>}
      <PermissionDialog {...permissionGate.dialog} />
    </YStack>
  );
}
