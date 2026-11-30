import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";

import { keyValueStore } from "@/storage";
import { imageChoicesKey, readAppearanceGallery, type GalleryImage, type ImageChoices, type ImageKind } from "@/storage/appearanceImages";

type ProfileImages = { accountId: string; images: GalleryImage[]; choices: ImageChoices };

export function useProfileImages(accountId?: string) {
  const [loaded, setLoaded] = useState<ProfileImages>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const current = loaded?.accountId === accountId ? loaded : undefined;

  useFocusEffect(useCallback(() => {
    if (!accountId) return;
    let active = true;
    setError(undefined);
    void Promise.all([readAppearanceGallery(), keyValueStore.getJson<ImageChoices>(imageChoicesKey(accountId))])
      .then(([images, choices]) => {
        if (active) setLoaded({ accountId, images, choices: choices ?? {} });
      })
      .catch(() => {
        if (active) setError("Die Bildauswahl konnte nicht geladen werden.");
      });
    return () => { active = false; };
  }, [accountId]));

  async function select(kind: ImageKind, id?: string) {
    if (!current || writing.current || current.choices[kind] === id) return;
    writing.current = true;
    setSaving(true);
    setError(undefined);
    const choices = { ...current.choices, [kind]: id };
    try {
      await keyValueStore.setJson(imageChoicesKey(current.accountId), choices);
      setLoaded((previous) => previous?.accountId === current.accountId ? { ...previous, choices } : previous);
    } catch {
      setError("Die Bildauswahl konnte nicht gespeichert werden.");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return {
    current, error, saving, select,
    avatar: current?.images.find((image) => image.kind === "avatar" && image.id === current.choices.avatar),
    background: current?.images.find((image) => image.kind === "background" && image.id === current.choices.background),
  };
}
