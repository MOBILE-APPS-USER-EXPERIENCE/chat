import * as Brightness from "expo-brightness";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

export async function keepQrScreenAwake(): Promise<() => Promise<void>> {
  let previousBrightness: number | null = null;
  try {
    previousBrightness = await Brightness.getBrightnessAsync();
    await Brightness.setBrightnessAsync(1);
  } catch {
    // Brightness is optional; failures must never block QR display.
  }
  try {
    await activateKeepAwakeAsync("qr-invite");
  } catch {
    // Keep-awake is optional; failures must never block QR display.
  }
  let restored = false;
  return async () => {
    if (restored) return;
    restored = true;
    try {
      deactivateKeepAwake("qr-invite");
    } catch {
      // Keep-awake cleanup is best-effort.
    }
    if (previousBrightness !== null) {
      try {
        await Brightness.setBrightnessAsync(previousBrightness);
      } catch {
        // Restoring brightness is best-effort.
      }
    }
  };
}
