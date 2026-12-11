import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";

import { useColorScheme } from "@/hooks/use-color-scheme";
import { adminService, storageEvents } from "@/messaging/runtime";
import { readAppearanceSettings, writeAppearanceSettings } from "@/storage/appearanceSettings";
import {
  appearanceColors, DEFAULT_APPEARANCE, mergeSharedAppearance, readAppearance, readSharedAppearance,
  toSharedAppearance, type Appearance, type SharedAppearance,
} from "@/utils/appearance";

type AppearanceContextValue = {
  settings: Appearance;
  mode: "light" | "dark";
  colors: ReturnType<typeof appearanceColors>;
  ready: boolean;
  failed: boolean;
  applyLocalPreferences: (value: Partial<Pick<Appearance, "mode" | "textScale">>) => void;
  applyShared: (value: Appearance) => void;
  commitShared: (value: SharedAppearance) => void;
  clearSharedDraft: () => void;
  font: (base: number) => number;
};

const AppearanceContext = createContext<AppearanceContextValue>({
  settings: DEFAULT_APPEARANCE,
  mode: "light",
  colors: appearanceColors(DEFAULT_APPEARANCE, "light"),
  ready: false,
  failed: false,
  applyLocalPreferences: () => undefined,
  applyShared: () => undefined,
  commitShared: () => undefined,
  clearSharedDraft: () => undefined,
  font: (base) => base,
});

export function AppearanceProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [localSettings, setLocalSettings] = useState(DEFAULT_APPEARANCE);
  const [sharedSettings, setSharedSettings] = useState<SharedAppearance>();
  const [draftSharedSettings, setDraftSharedSettings] = useState<SharedAppearance>();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const latestWrite = useRef<Promise<void>>(Promise.resolve());
  const systemMode = useColorScheme();
  const settings = mergeSharedAppearance(localSettings, draftSharedSettings ?? sharedSettings);
  const mode = settings.mode === "system" ? (systemMode ?? "light") : settings.mode;

  useEffect(() => {
    let active = true;
    let sharedRequestId = 0;
    const loadSharedSettings = (): void => {
      const requestId = ++sharedRequestId;
      void adminService.getSetting("appearance")
        .then((value) => {
          if (!active || requestId !== sharedRequestId) return;
          setSharedSettings(readSharedAppearance(value));
        })
        .catch(() => {
          if (active && requestId === sharedRequestId) setFailed(true);
        });
    };
    const unsubscribe = storageEvents.subscribeAnyChatData(loadSharedSettings);
    loadSharedSettings();

    void readAppearanceSettings()
      .then((stored) => {
        if (!active) return;
        const appearance = readAppearance(stored);
        if (appearance) setLocalSettings(appearance);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const applyLocalPreferences = useCallback((
    value: Partial<Pick<Appearance, "mode" | "textScale">>,
  ) => {
    const nextLocalSettings = { ...localSettings, ...value };
    setLocalSettings(nextLocalSettings);
    setFailed(false);
    const storedSettings = nextLocalSettings;
    const write: Promise<void> = latestWrite.current
      .then(() => writeAppearanceSettings(storedSettings))
      .catch(() => {
        if (latestWrite.current === write) setFailed(true);
      });
    latestWrite.current = write;
  }, [localSettings]);

  const applyShared = useCallback((value: Appearance) => {
    setDraftSharedSettings(toSharedAppearance(value));
  }, []);

  const commitShared = useCallback((value: SharedAppearance) => {
    setSharedSettings(value);
    setDraftSharedSettings(undefined);
  }, []);

  const clearSharedDraft = useCallback(() => {
    setDraftSharedSettings(undefined);
  }, []);

  return (
    <AppearanceContext.Provider value={{
      settings,
      mode,
      colors: appearanceColors(settings, mode),
      ready,
      failed,
      applyLocalPreferences,
      applyShared,
      commitShared,
      clearSharedDraft,
      font: (base) => Math.round(base * settings.textScale),
    }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
