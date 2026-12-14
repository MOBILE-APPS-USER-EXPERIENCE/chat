import { YStack } from "tamagui";
import { WebView } from "react-native-webview";
import type { MapCoordinates } from "@/utils/location-link";

export default function LocationMap({ uri }: Readonly<{ uri: string; coordinates: MapCoordinates }>) {
  return (
    <YStack w="100%" h={160} overflow="hidden" backgroundColor="backgroundElement">
      <WebView accessibilityLabel="OpenStreetMap-Kartenvorschau"
        source={{ uri }} originWhitelist={["https://www.openstreetmap.org"]}
        onShouldStartLoadWithRequest={(request) => request.url === uri}
        setSupportMultipleWindows={false} sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false}
        allowsLinkPreview={false} />
    </YStack>
  );
}
