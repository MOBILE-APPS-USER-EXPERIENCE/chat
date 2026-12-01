import { keyValueStore } from "@/storage";

export type ImageKind = "avatar" | "background";
export type GalleryImage = { id: string; kind: ImageKind; source: string; name: string };
export type ImageChoices = Partial<Record<ImageKind, string>>;
export const galleryStorageKey = "chat.appearance.gallery.v1";

export async function readAppearanceGallery() {
  return (await keyValueStore.getJson<GalleryImage[]>(galleryStorageKey)) ?? [];
}

export function writeAppearanceGallery(images: GalleryImage[]) {
  return keyValueStore.setJson(galleryStorageKey, images);
}

export const imageChoicesKey = (accountId: string) => `chat.appearance.images.v1.${accountId}`;

export function readImageChoices(accountId: string) {
  return keyValueStore.getJson<ImageChoices>(imageChoicesKey(accountId));
}

export function writeImageChoices(accountId: string, choices: ImageChoices) {
  return keyValueStore.setJson(imageChoicesKey(accountId), choices);
}
