import { useEffect, useSyncExternalStore } from "react";

import { getSharedImages, storageEvents, syncRuntime } from "@/messaging/runtime";
import { EMPTY_GALLERY } from "@/messaging/sharedImages";
import { useSession } from "@/session";

const subscribe = (listener: () => void) => storageEvents.subscribeSharedImages(listener);
const noImage = () => undefined;
const emptyGallery = () => EMPTY_GALLERY;

export function useSharedImages() {
  const session = useSession();
  const accountId = session.status === "signed_in" ? session.account.id : undefined;
  const images = accountId ? getSharedImages(accountId) : undefined;
  useEffect(() => {
    if (!images) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const restore = () => {
      if (!active) return;
      if (!syncRuntime.getAccountStorage(accountId)) {
        retry = setTimeout(restore, 200);
        return;
      }
      void images.restore().catch((error: unknown) => {
        if (!active) return;
        console.warn("Restoring the shared image gallery failed.", error);
        retry = setTimeout(restore, 30_000);
      });
    };
    restore();
    return () => { active = false; clearTimeout(retry); };
  }, [accountId, images]);
  return images;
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
    if (!id || !images) return;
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
  }, [directPhoto, id, images]);

  return source;
}
