import { keyValueStore } from "@/storage";

export type ImageKind = "avatar" | "background";
export type GalleryImage = { id: string; kind: ImageKind; source: string; name: string };
export type ImageChoices = Partial<Record<ImageKind, string>>;
export const galleryStorageKey = "chat.appearance.gallery.v1";

export async function readAppearanceGallery() {
  return (await keyValueStore.getJson<GalleryImage[]>(galleryStorageKey)) ?? [];
}

export const imageChoicesKey = (accountId: string) => `chat.appearance.images.v1.${accountId}`;
