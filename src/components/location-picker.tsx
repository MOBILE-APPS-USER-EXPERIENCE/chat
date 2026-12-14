import { Link } from "expo-router";
import { useState } from "react";
import { Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button, Input } from "@/components/controls";
import { Spacing } from "@/config/layout";
import { APPLE_MAPS_HOME, GOOGLE_MAPS_HOME, parseLocationInput, type MapCoordinates } from "@/utils/location-link";

export default function LocationPicker({ onPick, onUseCurrent, onCancel }: Readonly<{
  onPick: (coordinates: MapCoordinates) => void;
  onUseCurrent: () => void;
  onCancel: () => void;
}>) {
  const [input, setInput] = useState("");
  const coordinates = parseLocationInput(input);

  return (
    <ConfirmDialog visible title="Standort teilen" message="Nutze deinen aktuellen Standort oder füge einen anderen Ort hinzu."
      confirmLabel="Standort übernehmen" confirmDisabled={!coordinates} destructive={false}
      onCancel={onCancel} onConfirm={() => { if (coordinates) onPick(coordinates); }}>
      <YStack gap={Spacing.two}>
        <Button self="flex-start" variant="quiet" onPress={onUseCurrent}>Aktuellen Standort verwenden</Button>
        <Text color="text">Koordinaten oder Kartenlink</Text>
        <Input aria-label="Koordinaten oder Kartenlink" value={input} onChangeText={setInput}
          autoCapitalize="none" autoCorrect={false} placeholder="52.5200, 13.4050" />
        {input.trim().length > 0 && !coordinates && (
          <Text color="textSecondary">
            Gib Koordinaten ein oder füge einen vollständigen Kartenlink mit Koordinaten ein.
          </Text>
        )}
        <XStack gap={Spacing.three} flexWrap="wrap">
          <Link href={APPLE_MAPS_HOME} target="_blank" rel="noopener noreferrer" asChild>
            <Text render="a" color="text" textDecorationLine="underline">In Apple Maps suchen</Text>
          </Link>
          <Link href={GOOGLE_MAPS_HOME} target="_blank" rel="noopener noreferrer" asChild>
            <Text render="a" color="text" textDecorationLine="underline">In Google Maps suchen</Text>
          </Link>
        </XStack>
      </YStack>
    </ConfirmDialog>
  );
}
