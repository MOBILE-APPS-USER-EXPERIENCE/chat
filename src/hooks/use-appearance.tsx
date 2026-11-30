import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";

import { useColorScheme } from "@/hooks/use-color-scheme";
import { keyValueStore } from "@/storage";
import { appearanceColors, DEFAULT_APPEARANCE, readAppearance, type Appearance } from "@/utils/appearance";

const STORAGE_KEY = "chat.appearance.v1";

type AppearanceContextValue = {
  settings: Appearance;
  mode: "light" | "dark";
  colors: ReturnType<typeof appearanceColors>;
  ready: boolean;
  failed: boolean;
  apply: (value: Appearance) => void;
  font: (base: number) => number;
};

const AppearanceContext = createContext<AppearanceContextValue>({
  settings: DEFAULT_APPEARANCE,
  mode: "light",
  colors: appearanceColors(DEFAULT_APPEARANCE, "light"),
  ready: false,
  failed: false,
  apply: () => undefined,
  font: (base) => base,
});

export function AppearanceProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [settings, setSettings] = useState(DEFAULT_APPEARANCE);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const latestWrite = useRef<Promise<void>>(Promise.resolve());
  const systemMode = useColorScheme();
  const mode = settings.mode === "system" ? (systemMode ?? "light") : settings.mode;

  useEffect(() => {
    let active = true;
    void keyValueStore.getJson<unknown>(STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        const appearance = readAppearance(stored);
        if (appearance) setSettings(appearance);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => { active = false; };
  }, []);

  const apply = useCallback((value: Appearance) => {
    setSettings(value);
    setFailed(false);
    const write: Promise<void> = latestWrite.current
      .then(() => keyValueStore.setJson(STORAGE_KEY, value))
      .catch(() => {
        if (latestWrite.current === write) setFailed(true);
      });
    latestWrite.current = write;
  }, []);

  return (
    <AppearanceContext.Provider value={{
      settings,
      mode,
      colors: appearanceColors(settings, mode),
      ready,
      failed,
      apply,
      font: (base) => Math.round(base * settings.textScale),
    }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
