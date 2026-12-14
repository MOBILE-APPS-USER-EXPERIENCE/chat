import { Link } from "expo-router";
import { Text, XStack, YStack } from "tamagui";

import LocationMap from "@/components/location-map";
import { MapPin } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { locationLink, locationPreviewUrl, type MapCoordinates } from "@/utils/location-link";

export default function LocationPreview({ coordinates }: Readonly<{ coordinates: MapCoordinates }>) {
  const uri = locationPreviewUrl(coordinates);

  return (
    <YStack w={280} maxW="100%" rounded={12} overflow="hidden" backgroundColor="background">
      {uri && <LocationMap key={uri} uri={uri} coordinates={coordinates} />}
      <YStack px={Spacing.three} py={Spacing.two} gap={Spacing.two}>
        <XStack gap={Spacing.two} items="center">
          <MapPin size={16} color="accent" aria-hidden />
          <Text color="text" fontWeight="600">Standort</Text>
        </XStack>
        <XStack gap={Spacing.two} flexWrap="wrap">
          <Link href={locationLink(coordinates, "apple")} target="_blank" rel="noopener noreferrer" asChild>
            <Text render="a" aria-label="In Apple Maps öffnen" color="text" fontSize={FontSize.small}
              backgroundColor="backgroundElement" px={Spacing.two} py={Spacing.one} rounded={Spacing.three}>Apple Maps</Text>
          </Link>
          <Link href={locationLink(coordinates, "google")} target="_blank" rel="noopener noreferrer" asChild>
            <Text render="a" aria-label="In Google Maps öffnen" color="text" fontSize={FontSize.small}
              backgroundColor="backgroundElement" px={Spacing.two} py={Spacing.one} rounded={Spacing.three}>Google Maps</Text>
          </Link>
        </XStack>
      </YStack>
    </YStack>
  );
}
