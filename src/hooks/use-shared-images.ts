import { useEffect, useSyncExternalStore } from "react";

import { getSharedImages, storageEvents } from "@/messaging/runtime";
import { EMPTY_GALLERY } from "@/messaging/sharedImages";
import { useSession } from "@/session";

const subscribe = (listener: () => void) => storageEvents.subscribeSharedImages(listener);
const noImage = () => undefined;
const emptyGallery = () => EMPTY_GALLERY;

export function useSharedImages() {
  const session = useSession();
  return session.status === "signed_in" ? getSharedImages(session.account.id) : undefined;
}

export function useSharedGallery() {
  const images = useSharedImages();
  const catalog = useSyncExternalStore(subscribe, () => images?.catalog() ?? EMPTY_GALLERY, emptyGallery);
  return { images, catalog };
}

export function useAvatarImageId(hash?: string): string | undefined {
  const images = useSharedImages();
  return useSyncExternalStore(subscribe, () => hash ? images?.avatar(hash) : undefined, noImage);
}

export function useSharedImage(imageId?: string): string | undefined {
  return useImageSource(imageId, false);
}

export function useSharedPhoto(photoId?: string): string | undefined {
  return useImageSource(photoId, true);
}

function useImageSource(id: string | undefined, directPhoto: boolean): string | undefined {
  const images = useSharedImages();
  const source = useSyncExternalStore(
    subscribe, () => id ? (directPhoto ? images?.photoSource(id) : images?.source(id)) : undefined, noImage,
  );

  useEffect(() => {
    if (!id || source !== undefined || !images) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      const request = directPhoto ? images.loadPhoto(id) : images.load(id);
      void request.catch(() => {
        if (active) retry = setTimeout(load, 30_000);
      });
    };
    load();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [directPhoto, id, images, source]);

  return source;
}
