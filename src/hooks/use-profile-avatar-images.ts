import { useEffect, useRef, useState } from "react";

import { profileService, storageEvents } from "@/messaging/runtime";

export function useProfileAvatarImages(userids: readonly string[]): {
  images: Record<string, string>;
  loading: boolean;
  error?: string;
} {
  const [images, setImages] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestId = useRef(0);
  const key = userids.join("\u0000");

  useEffect(() => {
    let cancelled = false;
    const load = (): void => {
      const id = ++requestId.current;
      setLoading(true);
      setError(undefined);
      void (async () => {
        try {
          const profiles = await profileService.getMetadataFor(userids);
          let hadPhotoError = false;
          const entries = await Promise.all(
            Object.entries(profiles).map(async ([userid, profile]) => {
              if (!profile?.avatarPhotoId) return [userid.toLowerCase(), undefined] as const;
              try {
                const photo = await profileService.getPhoto(profile.avatarPhotoId);
                if (!photo) return [userid.toLowerCase(), undefined] as const;
                const contentType = photo.contentType ?? "image/png";
                return [
                  userid.toLowerCase(),
                  `data:${contentType};base64,${photo.base64}`,
                ] as const;
              } catch {
                hadPhotoError = true;
                return [userid.toLowerCase(), undefined] as const;
              }
            }),
          );
          if (cancelled || id !== requestId.current) return;
          setImages(Object.fromEntries(entries.filter((entry) => entry[1] !== undefined)));
          if (hadPhotoError) setError("Einige Profilbilder konnten nicht geladen werden.");
          setLoading(false);
        } catch {
          if (cancelled || id !== requestId.current) return;
          setError("Profilbilder konnten nicht geladen werden.");
          setLoading(false);
        }
      })();
    };

    load();
    const unsubscribe = storageEvents.subscribeAnyChatData(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [key, userids]);

  return { images, loading, error };
}
