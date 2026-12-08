import { useState } from "react";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import { Spacing } from "@/config/layout";
import { profileService } from "@/messaging/runtime";
import {
  assertAvatarFileSize,
  PROFILE_AVATAR_DIMENSION,
  squareAvatarCrop,
} from "@/utils/profile-avatar";

export default function ProfileAvatarEditor({
  image,
  placeholder,
  onImageChange,
}: Readonly<{
  image?: string;
  placeholder: string;
  onImageChange: (image: string | undefined) => void;
}>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [avatarOverride, setAvatarOverride] = useState<{ source?: string; image?: string }>();
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const displayedImage = avatarOverride && avatarOverride.source === image
    ? avatarOverride.image
    : image;

  async function pickAvatar() {
    setError(undefined);
    setBusy(true);
    try {
      const selection = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 1,
      });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      if (!asset) {
        setError("Ein Bild wurde nicht ausgewählt.");
        return;
      }

      let fileSize = asset.fileSize;
      if (fileSize === undefined) {
        const response = await fetch(asset.uri);
        if (!response.ok) throw new Error("Die Bildgröße konnte nicht überprüft werden.");
        fileSize = (await response.blob()).size;
      }
      assertAvatarFileSize(fileSize);

      const crop = squareAvatarCrop(asset.width, asset.height);
      const context = ImageManipulator.ImageManipulator.manipulate(asset.uri);
      context.crop(crop).resize({
        width: PROFILE_AVATAR_DIMENSION,
        height: PROFILE_AVATAR_DIMENSION,
      });
      const rendered = await context.renderAsync();
      const png = await rendered.saveAsync({
        format: ImageManipulator.SaveFormat.PNG,
        base64: true,
      });
      if (!png.base64 || png.width !== PROFILE_AVATAR_DIMENSION || png.height !== PROFILE_AVATAR_DIMENSION) {
        throw new Error("Das Profilbild konnte nicht in PNG umgewandelt werden.");
      }

      const dataUri = `data:image/png;base64,${png.base64}`;
      await profileService.setOwnAvatar(dataUri);
      setAvatarOverride({ source: image, image: dataUri });
      onImageChange(dataUri);
    } catch (caughtError) {
      const message = caughtError instanceof Error ? caughtError.message : "";
      if (message === "Das Bild darf höchstens 5 MB groß sein." ||
        message === "Die Bildgröße konnte nicht überprüft werden." ||
        message === "Die Bildmaße konnten nicht gelesen werden.") {
        setError(message);
      } else if (message === "Avatar must be a square PNG of at most 5 MB") {
        setError("Das bearbeitete Profilbild darf höchstens 5 MB groß sein.");
      } else if (message === "Das Profilbild konnte nicht in PNG umgewandelt werden.") {
        setError(message);
      } else {
        setError("Das Profilbild konnte nicht gespeichert werden.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function removeAvatar() {
    setConfirmRemoval(false);
    setError(undefined);
    setBusy(true);
    try {
      await profileService.removeOwnAvatar();
      setAvatarOverride({ source: image });
      onImageChange(undefined);
    } catch {
      setError("Das Profilbild konnte nicht entfernt werden.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack items="center" gap={Spacing.two}>
      <Avatar label="Eigenes Profilbild" placeholder={placeholder} image={displayedImage} />
      <XStack gap={Spacing.two} flexWrap="wrap" justify="center">
        <Button disabled={busy} onPress={() => void pickAvatar()}>
          {busy ? "Profilbild wird verarbeitet …" : "Profilbild auswählen"}
        </Button>
        {displayedImage && (
          <Button variant="outlined" disabled={busy} onPress={() => setConfirmRemoval(true)}>
            Profilbild entfernen
          </Button>
        )}
      </XStack>
      <Text color="textSecondary" text="center">
        Bilddatei bis 5 MB; das Bild wird quadratisch zugeschnitten, auf 512 × 512 Pixel verkleinert und als PNG gespeichert.
      </Text>
      {error && <Text role="alert" color="error">{error}</Text>}
      <ConfirmDialog
        visible={confirmRemoval}
        title="Profilbild entfernen"
        message="Möchtest du dein Profilbild entfernen?"
        confirmLabel="Entfernen"
        onConfirm={() => void removeAvatar()}
        onCancel={() => setConfirmRemoval(false)}
      />
    </YStack>
  );
}
