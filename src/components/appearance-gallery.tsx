import { useEffect, useRef, useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import AppearanceImageField from "@/components/appearance-image-field";
import SharedAvatarGallery from "@/components/shared-avatar-gallery";
import { Spacing } from "@/config/layout";
import { newId } from "@/storage";
import { readAppearanceGallery, writeAppearanceGallery, type GalleryImage, type ImageKind } from "@/storage/appearanceImages";

const thumbnailStyle: ImageStyle = { width: "100%", height: "100%" };
const groups = [
  { kind: "background", title: "Chat-Hintergründe", addLabel: "Chat-Hintergrund hinzufügen", maxDimension: 1280 },
] as const;

export default function AppearanceGallery({ onPreview, previews }: Readonly<{
  onPreview: (kind: ImageKind, image: string | undefined) => void;
  previews: Partial<Record<ImageKind, string>>;
}>) {
  const [images, setImages] = useState<GalleryImage[]>([]);
  const latestImages = useRef<GalleryImage[]>([]);
  const pendingWrite = useRef<Promise<void>>(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();
  const [removal, setRemoval] = useState<GalleryImage>();

  useEffect(() => {
    let active = true;
    void readAppearanceGallery().then((stored) => {
      if (!active) return;
      latestImages.current = stored;
      setImages(latestImages.current);
      setReady(true);
    }).catch(() => {
      if (active) setError("Die Galerie konnte nicht geladen werden.");
    });
    return () => { active = false; };
  }, []);

  function writeImages(update: (current: GalleryImage[]) => GalleryImage[]) {
    const write = pendingWrite.current.then(async () => {
      const next = update(latestImages.current);
      await writeAppearanceGallery(next);
      latestImages.current = next;
      setImages(next);
    });
    pendingWrite.current = write.catch(() => {
      // The upload field or removal action reports the failure to the user.
    });
    return write;
  }

  async function removeImage(image: GalleryImage) {
    setRemoval(undefined);
    setError(undefined);
    try {
      await writeImages((current) => current.filter(({ id }) => id !== image.id));
      if (previews[image.kind] === image.source) onPreview(image.kind, undefined);
    } catch {
      setError("Das Bild konnte nicht aus der Galerie entfernt werden.");
    }
  }

  return (
    <YStack gap={Spacing.three}>
      <SharedAvatarGallery existing={images} selected={previews.avatar}
        onPreview={(image) => onPreview("avatar", image)} />
      {groups.map(({ kind, title, addLabel, maxDimension }) => {
        const group = images.filter((image) => image.kind === kind);
        return (
          <YStack key={kind} gap={Spacing.two}>
            <Text role="heading" color="text" fontWeight="700">{title}</Text>
            <AppearanceImageField label={addLabel} maxDimension={maxDimension} disabled={!ready}
              onAdd={(source, name) => writeImages((current) =>
                current.some((image) => image.kind === kind && image.source === source)
                  ? current
                  : [...current, { id: newId(), kind, source, name }])} />
            {ready && group.length === 0 && <Text color="textSecondary">Noch keine Bilder hinzugefügt.</Text>}
            <XStack flexWrap="wrap" gap={Spacing.two}>
              {group.map((image) => (
                <YStack key={image.id} w={144} gap={Spacing.one}>
                  <Button aria-label={`Vorschau: ${image.name}`} aria-pressed={previews[kind] === image.source}
                    p={Spacing.one} h="auto" borderWidth={2}
                    borderColor={previews[kind] === image.source ? "accent" : "backgroundSelected"}
                    onPress={() => onPreview(kind, image.source)}>
                    <YStack w="100%" gap={Spacing.one}>
                      <YStack h={80} rounded={Spacing.two} overflow="hidden">
                        <Image source={{ uri: image.source }} resizeMode="cover" style={thumbnailStyle} />
                      </YStack>
                      <Text color="text" numberOfLines={1}>{image.name}</Text>
                    </YStack>
                  </Button>
                  <Button variant="quiet" size="sm" aria-label={`${image.name} entfernen`}
                    onPress={() => setRemoval(image)}>Entfernen</Button>
                </YStack>
              ))}
            </XStack>
            {previews[kind] && <Button self="flex-start" variant="quiet" onPress={() => onPreview(kind, undefined)}>
              Standard in der Vorschau
            </Button>}
          </YStack>
        );
      })}
      {error && <Text role="alert" color="error">{error}</Text>}
      {removal && (
        <ConfirmDialog visible title="Bild entfernen" message={`„${removal.name}“ aus der lokalen Galerie entfernen?`}
          confirmLabel="Entfernen" onConfirm={() => void removeImage(removal)} onCancel={() => setRemoval(undefined)} />
      )}
    </YStack>
  );
}
