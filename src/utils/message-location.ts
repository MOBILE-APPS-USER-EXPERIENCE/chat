import { getCurrentPositionAsync, requestForegroundPermissionsAsync } from "expo-location";

export async function getMessageCoordinates() {
  const permission = await requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error("Bitte erlaube den Standortzugriff in den Geräteeinstellungen.");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      getCurrentPositionAsync(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Der Standort konnte nicht rechtzeitig ermittelt werden.")), 20_000);
      }),
    ]);
    return position.coords;
  } finally {
    clearTimeout(timeout);
  }
}
