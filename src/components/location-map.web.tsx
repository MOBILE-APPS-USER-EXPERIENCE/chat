import { Link } from "expo-router";
import { useState } from "react";
import { Text, YStack } from "tamagui";

import { MapPin } from "@/components/icons";
import { Spacing } from "@/config/layout";
import { type MapCoordinates } from "@/utils/location-link";

const TILE_SIZE = 256;
const ZOOM = 16;
const TILE_COUNT = 2 ** ZOOM;
const MAP_HEIGHT = 160;
const TILE_SERVER = "https://tile.openstreetmap.org";
const ATTRIBUTION_URL = "https://www.openstreetmap.org/copyright";

function visibleTiles({ latitude, longitude }: MapCoordinates, width: number) {
  const worldSize = TILE_SIZE * TILE_COUNT;
  const lat = latitude * Math.PI / 180;
  // OpenStreetMap uses Web Mercator x/y tile coordinates.
  const left = (longitude + 180) / 360 * worldSize - width / 2;
  const top = (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * worldSize - MAP_HEIGHT / 2;
  const tiles = [];
  for (let x = Math.floor(left / TILE_SIZE); x * TILE_SIZE < left + width; x += 1) {
    const wrappedX = (x + TILE_COUNT) % TILE_COUNT;
    for (let y = Math.max(0, Math.floor(top / TILE_SIZE)); y < TILE_COUNT && y * TILE_SIZE < top + MAP_HEIGHT; y += 1) {
      tiles.push({ x, y, left: x * TILE_SIZE - left, top: y * TILE_SIZE - top,
        url: `${TILE_SERVER}/${ZOOM}/${wrappedX}/${y}.png` });
    }
  }
  return tiles;
}

export default function LocationMap({ coordinates }: Readonly<{ uri: string; coordinates: MapCoordinates }>) {
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);

  return (
    <YStack w="100%" h={MAP_HEIGHT} overflow="hidden" position="relative" backgroundColor="backgroundElement"
      aria-label="OpenStreetMap-Kartenvorschau" onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      {width > 0 && !failed && visibleTiles(coordinates, width).map((tile) => (
        <YStack key={`${tile.x}/${tile.y}`} position="absolute" l={tile.left} t={tile.top} w={TILE_SIZE} h={TILE_SIZE}>
          <img src={tile.url} alt="" width={TILE_SIZE} height={TILE_SIZE} loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin" draggable={false} onError={() => setFailed(true)} />
        </YStack>
      ))}
      {failed ? (
        <YStack flex={1} items="center" justify="center">
          <Text color="textSecondary">Kartenvorschau nicht verfügbar</Text>
        </YStack>
      ) : width > 0 && (
        <YStack position="absolute" l={width / 2 - 14} t={MAP_HEIGHT / 2 - 27}
          w={28} h={28} rounded={14} items="center" justify="center"
          backgroundColor="accent" borderWidth={2} borderColor="accentContrast" aria-hidden>
          <MapPin size={17} color="accentContrast" />
        </YStack>
      )}
      <YStack position="absolute" r={0} b={0} px={Spacing.one} backgroundColor="background">
        <Link href={ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer" asChild>
          <Text render="a" color="textSecondary" fontSize={10}>© OpenStreetMap-Mitwirkende</Text>
        </Link>
      </YStack>
    </YStack>
  );
}
