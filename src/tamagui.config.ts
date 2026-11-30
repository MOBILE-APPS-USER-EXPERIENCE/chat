import { defaultConfig } from "@tamagui/config/v6";
import { createFont, createTamagui, isWeb } from "tamagui";
import { animations } from "./config/animations";
import { brandColors } from "./utils/appearance";

const systemFont = createFont({
  ...defaultConfig.fonts.body,
  family: isWeb ? "system-ui" : "System",
});

// Monospace font for developer-facing output (e.g. the SQLite spike screen).
const monoFont = createFont({
  ...defaultConfig.fonts.body,
  family: isWeb
    ? "ui-monospace, SFMono-Regular, Menlo, monospace"
    : "monospace",
});

const brandThemes = {
  light: {
    ...defaultConfig.themes.light,
    ...brandColors.light,
  },
  dark: {
    ...defaultConfig.themes.dark,
    ...brandColors.dark,
  },
};

export const tamaguiConfig = createTamagui({
  ...defaultConfig,
  animations: animations,
  fonts: {
    ...defaultConfig.fonts,
    body: systemFont,
    heading: systemFont,
    mono: monoFont,
  },
  themes: {
    ...defaultConfig.themes,
    ...brandThemes,
  },
});

export default tamaguiConfig;

export type Conf = typeof tamaguiConfig;

declare module "tamagui" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Tamagui requires interface module augmentation
  interface TamaguiCustomConfig extends Conf { }
}
