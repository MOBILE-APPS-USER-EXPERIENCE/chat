import { keyValueStore } from "@/storage";
import type { Appearance } from "@/utils/appearance";

const STORAGE_KEY = "chat.appearance.v1";

export function readAppearanceSettings() {
  return keyValueStore.getJson<unknown>(STORAGE_KEY);
}

export function writeAppearanceSettings(value: Appearance) {
  return keyValueStore.setJson(STORAGE_KEY, value);
}
