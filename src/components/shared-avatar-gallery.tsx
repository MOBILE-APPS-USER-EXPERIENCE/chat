import { useState } from "react";
import { Text, XStack, YStack } from "tamagui";

import AppearanceImageField from "@/components/appearance-image-field";
import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import { SharedImageThumbnail } from "@/components/shared-image-choices";
import { Spacing } from "@/config/layout";
import { useSharedGallery } from "@/hooks/use-shared-images";
import type { CatalogImage } from "@/messaging/sharedImages";
import type { GalleryImage } from "@/storage/appearanceImages";
import { describeAuthError } from "@/utils/auth-error";
import { prepareCatalogImage } from "@/utils/catalog-image-file";

const PROFILE_IMAGE_SIZE = 256;

export default function SharedAvatarGallery({ onPreview, selected, existing }: Readonly<{
  onPreview: (imageId: string | undefined) => void;
  selected?: string;
  existing: readonly GalleryImage[];
}>) {
  const { images, catalog } = useSharedGallery();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [removal, setRemoval] = useState<CatalogImage>();
  const [imported, setImported] = useState<Set<string>>();

  async function add(photo: string, name: string) {
    if (!images) throw new Error("Die Bildergalerie wird noch geladen.");
    await images.add(name.trim().slice(0, 120) || "Bild", photo);
  }

  async function importImage(image: GalleryImage) {
    setBusy(true);
    setError(undefined);
    try {
      await add(await prepareCatalogImage(image.source, PROFILE_IMAGE_SIZE), image.name);
      setImported((previous) => new Set(previous).add(image.id));
    } catch (issue) {
      setError(describeAuthError(issue, "Das Profilbild konnte nicht übernommen werden."));
    } finally {
      setBusy(false);
    }
  }

  async function removeImage(image: CatalogImage) {
    if (!images) return;
    setRemoval(undefined);
    setBusy(true);
    setError(undefined);
    try {
      await images.remove(image.id);
      if (selected === image.id) onPreview(undefined);
    } catch (issue) {
      setError(describeAuthError(issue, "Das Profilbild konnte nicht entfernt werden."));
    } finally {
      setBusy(false);
    }
  }

  const availableLocally = existing.filter((image) => image.kind === "avatar" && !imported?.has(image.id));

  return (
    <YStack gap={Spacing.two}>
      <Text role="heading" color="text" fontWeight="700">Profilbilder</Text>
      <Text color="textSecondary">Hochgeladene Profilbilder stehen allen auf diesem Server zur Auswahl.</Text>
      <AppearanceImageField label="Profilbild hochladen" output="png" maxDimension={PROFILE_IMAGE_SIZE}
        disabled={!images || busy} onAdd={add} />
      {images && availableLocally.length > 0 && (
        <YStack gap={Spacing.one}>
          <Text color="textSecondary">Vorhandene Profilbilder auf diesem Gerät</Text>
          {availableLocally.map((image) => (
            <Button key={image.id} variant="quiet" self="flex-start" disabled={busy}
              onPress={() => void importImage(image)}>{image.name} veröffentlichen</Button>
          ))}
        </YStack>
      )}
      {catalog.length === 0 && <Text color="textSecondary">Noch keine Profilbilder hochgeladen.</Text>}
      <XStack flexWrap="wrap" gap={Spacing.two}>
        {catalog.map((image) => (
          <YStack key={image.id} w={144} gap={Spacing.one}>
            <Button aria-label={`Vorschau: ${image.name}`} aria-pressed={selected === image.id}
              p={Spacing.one} h="auto" borderWidth={2}
              borderColor={selected === image.id ? "accent" : "backgroundSelected"}
              onPress={() => onPreview(image.id)}>
              <SharedImageThumbnail image={image} />
            </Button>
            {images?.owns(image) && (
              <Button variant="quiet" size="sm" disabled={busy} aria-label={`${image.name} entfernen`}
                onPress={() => setRemoval(image)}>Entfernen</Button>
            )}
          </YStack>
        ))}
      </XStack>
      {selected && <Button self="flex-start" variant="quiet" onPress={() => onPreview(undefined)}>
        Standard in der Vorschau
      </Button>}
      {error && <Text role="alert" color="error">{error}</Text>}
      {removal && (
        <ConfirmDialog visible title="Profilbild entfernen"
          message={`„${removal.name}“ aus der gemeinsamen Galerie entfernen?`}
          confirmLabel="Entfernen" onConfirm={() => void removeImage(removal)} onCancel={() => setRemoval(undefined)} />
      )}
    </YStack>
  );
}
