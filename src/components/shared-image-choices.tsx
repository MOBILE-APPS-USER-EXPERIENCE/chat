import { useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { ScrollView, Text, XStack, YStack } from "tamagui";

import { Button } from "@/components/controls";
import { Spacing } from "@/config/layout";
import { useSharedGallery, useSharedImage } from "@/hooks/use-shared-images";
import { AccessDeniedError } from "@/messaging/errors";
import type { CatalogImage } from "@/messaging/sharedImages";
import { ACCESS_DENIED_MESSAGE, describeAuthError } from "@/utils/auth-error";

const thumbnail: ImageStyle = { width: "100%", height: 72 };

export function SharedImageThumbnail({ image }: Readonly<{ image: CatalogImage }>) {
  const uri = useSharedImage(image.id);
  return (
    <YStack w="100%" gap={Spacing.one}>
      {uri && <Image source={{ uri }} resizeMode="cover" style={thumbnail} />}
      {!uri && <Text color="textSecondary">Bild nicht verfügbar</Text>}
      <Text color="text" numberOfLines={1}>{image.name}</Text>
    </YStack>
  );
}

export default function SharedImageChoices({ selected, onSelect }: Readonly<{
  selected?: string;
  onSelect: (id: string | null) => Promise<void>;
}>) {
  const { catalog } = useSharedGallery();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function select(id: string | null) {
    if (saving || (selected ?? null) === id) return;
    setSaving(true);
    setError(undefined);
    try {
      await onSelect(id);
    } catch (issue) {
      setError(issue instanceof AccessDeniedError ? ACCESS_DENIED_MESSAGE :
        describeAuthError(issue, "Die Bildauswahl konnte nicht gespeichert werden."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <YStack w="100%" gap={Spacing.two}>
      {catalog.length === 0 && <Text color="textSecondary">Im Theming-Baukasten wurden noch keine Profilbilder hochgeladen.</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator aria-label="Profilbild auswählen">
        <XStack gap={Spacing.two} p={Spacing.one}>
          <Button aria-label="Profilbild: Standard" aria-pressed={!selected} disabled={saving}
            w={128} h="auto" borderWidth={2} borderColor={!selected ? "accent" : "backgroundSelected"}
            onPress={() => void select(null)}>
            Standard
          </Button>
          {catalog.map((image) => (
            <Button key={image.id} aria-label={`Profilbild: ${image.name}`} aria-pressed={selected === image.id}
              disabled={saving} w={128} h="auto" p={Spacing.one} borderWidth={2}
              borderColor={selected === image.id ? "accent" : "backgroundSelected"}
              onPress={() => void select(image.id)}>
              <SharedImageThumbnail image={image} />
            </Button>
          ))}
        </XStack>
      </ScrollView>
      {error && <Text role="alert" color="error">{error}</Text>}
    </YStack>
  );
}
