export const APPEARANCE_MODES = ["system", "light", "dark"] as const;
export const TEXT_SCALES = [0.9, 1, 1.15, 1.3] as const;
export const APPEARANCE_PRESETS = {
  campus: { label: "Campus", accent: "#b6163d", tint: "#4e8db9" },
  forest: { label: "Wald", accent: "#147858", tint: "#57ad91" },
  lavender: { label: "Lavendel", accent: "#7150b5", tint: "#a795d0" },
  amber: { label: "Bernstein", accent: "#995114", tint: "#c99350" },
} as const;

export type AppearanceMode = typeof APPEARANCE_MODES[number];
export type PaletteMode = Exclude<AppearanceMode, "system">;
export type TextScale = typeof TEXT_SCALES[number];
export type AppearancePreset = keyof typeof APPEARANCE_PRESETS | "custom";
export const APPEARANCE_COLOR_LABELS = {
  text: "Text",
  textSecondary: "Sekundärer Text",
  background: "App-Hintergrund",
  backgroundElement: "Flächen und Eingabefelder",
  backgroundSelected: "Ausgewählte Flächen",
  backgroundSecondary: "Sekundärer Hintergrund",
  forwardedBubble: "Weitergeleitete Nachrichten",
  forwardedBubbleOwn: "Eigene weitergeleitete Nachrichten",
  error: "Fehlerfarbe",
  errorBackground: "Fehlerhintergrund",
  errorText: "Fehlertext",
} as const;
export type AppearanceColorKey = keyof typeof APPEARANCE_COLOR_LABELS;
export type AppearanceColorOverrides = Partial<Record<AppearanceColorKey, string>>;
export type AppearanceColorSettings = Record<PaletteMode, AppearanceColorOverrides>;

export const BUTTON_SHAPES = {
  standard: "Standard", square: "Eckig", rounded: "Abgerundet", pill: "Kapselform", custom: "Eigene Form",
} as const;
export const BUTTON_STYLES = { standard: "Standard", filled: "Akzentfläche", outline: "Kontur" } as const;
export const BUTTON_WIDTHS = { standard: "Normal", compact: "Schmal", wide: "Breit" } as const;
export const CORNER_LABELS = {
  topLeft: "Oben links", topRight: "Oben rechts", bottomLeft: "Unten links", bottomRight: "Unten rechts",
} as const;
export const SURFACE_LABELS = {
  fieldRadius: "Eingabefelder", cardRadius: "Karten und Menüs", bubbleRadius: "Nachrichtenblasen", avatarRadius: "Profilbilder",
} as const;
export const MAX_RADIUS = 80;

export type ButtonShape = keyof typeof BUTTON_SHAPES;
export type ButtonStyle = keyof typeof BUTTON_STYLES;
export type ButtonWidth = keyof typeof BUTTON_WIDTHS;
export type ButtonCorners = Record<keyof typeof CORNER_LABELS, number>;
export type SurfaceCorners = Record<keyof typeof SURFACE_LABELS, number>;

export const DEFAULT_SURFACES: SurfaceCorners = {
  fieldRadius: 6,
  cardRadius: 8,
  bubbleRadius: 8,
  avatarRadius: 32,
};

export type Appearance = {
  version: 3;
  mode: AppearanceMode;
  textScale: TextScale;
  preset: AppearancePreset;
  accent: string;
  tint: string;
  colorOverrides: AppearanceColorSettings;
  buttonShape: ButtonShape;
  buttonStyle: ButtonStyle;
  buttonWidth: ButtonWidth;
  buttonCorners: ButtonCorners;
  surfaces: SurfaceCorners;
};

export type SharedAppearance = Omit<Appearance, "mode" | "textScale">;

export const DEFAULT_APPEARANCE: Appearance = {
  version: 3,
  mode: "system",
  textScale: 1,
  preset: "campus",
  accent: APPEARANCE_PRESETS.campus.accent,
  tint: APPEARANCE_PRESETS.campus.tint,
  colorOverrides: { light: {}, dark: {} },
  buttonShape: "standard",
  buttonStyle: "standard",
  buttonWidth: "standard",
  buttonCorners: { topLeft: 4, topRight: 20, bottomLeft: 20, bottomRight: 4 },
  surfaces: DEFAULT_SURFACES,
};

export const brandColors = {
  light: {
    text: "#193058", accent: "#b6163d", accentContrast: "#ffffff",
    background: "#ffffff", backgroundElement: "#eaf2fa", backgroundSelected: "#b4d3ed",
    textSecondary: "#60646C", backgroundSecondary: "#ecf3fa",
    // ADR-010: forwarded messages, slightly darker than the normal bubbles.
    forwardedBubble: "#d4e3f1", forwardedBubbleOwn: "#9cc3e3",
    error: "#d64545", errorBackground: "#f8d7da", errorText: "#ffeaea",
  },
  dark: {
    text: "#eaf2fa", accent: "#b6163d", accentContrast: "#ffffff",
    background: "#193058", backgroundElement: "#005b94", backgroundSelected: "#4e8db9",
    textSecondary: "#bdc8d4", backgroundSecondary: "#203c6e",
    // ADR-010: forwarded messages, slightly darker than the normal bubbles.
    forwardedBubble: "#004a7a", forwardedBubbleOwn: "#3f789f",
    error: "#d64545", errorBackground: "#642127", errorText: "#ffeaea",
  },
};

export function readHex(value: unknown): `#${string}` | undefined {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim())
    ? value.trim().toLowerCase() as `#${string}` : undefined;
}

function readOption<T extends string>(options: Record<T, string>, value: unknown): T | undefined {
  return (Object.keys(options) as T[]).find((option) => option === value);
}

function isRadius(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_RADIUS;
}

function readRadii<T extends string>(defaults: Record<T, number>, value: unknown): Record<T, number> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Record<string, unknown>;
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as T[]) {
    const radius = fields[key];
    if (!isRadius(radius)) return undefined;
    result[key] = radius;
  }
  return result;
}

function readColorOverrides(value: unknown): AppearanceColorSettings | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const palettes = value as Record<string, unknown>;
  const result: AppearanceColorSettings = { light: {}, dark: {} };
  for (const mode of ["light", "dark"] as const) {
    const palette = palettes[mode];
    if (typeof palette !== "object" || palette === null || Array.isArray(palette)) return undefined;
    const fields = palette as Record<string, unknown>;
    for (const key of Object.keys(APPEARANCE_COLOR_LABELS) as AppearanceColorKey[]) {
      if (fields[key] === undefined) continue;
      const color = readHex(fields[key]);
      if (!color) return undefined;
      result[mode][key] = color;
    }
  }
  return result;
}

export function readAppearance(value: unknown): Appearance | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  const mode = APPEARANCE_MODES.find((option) => option === fields.mode);
  const textScale = TEXT_SCALES.find((option) => option === fields.textScale);
  const preset = (["campus", "forest", "lavender", "amber", "custom"] as const).find((option) => option === fields.preset);
  const accent = readHex(fields.accent);
  const tint = readHex(fields.tint);
  if (!mode || !textScale || !preset || !accent || !tint) return undefined;
  const settings = { ...DEFAULT_APPEARANCE, mode, textScale, preset, accent, tint };
  // Version 1 themes carry colors and text scale. They inherit the original shapes.
  if (fields.version === 1) return settings;
  if (fields.version !== 2 && fields.version !== 3) return undefined;
  const buttonShape = readOption(BUTTON_SHAPES, fields.buttonShape);
  const buttonStyle = readOption(BUTTON_STYLES, fields.buttonStyle);
  const buttonWidth = readOption(BUTTON_WIDTHS, fields.buttonWidth);
  const buttonCorners = readRadii(DEFAULT_APPEARANCE.buttonCorners, fields.buttonCorners);
  const surfaces = readRadii(DEFAULT_SURFACES, fields.surfaces);
  if (!buttonShape || !buttonStyle || !buttonWidth || !buttonCorners || !surfaces) return undefined;
  const colorOverrides = fields.version === 3
    ? readColorOverrides(fields.colorOverrides)
    : DEFAULT_APPEARANCE.colorOverrides;
  if (!colorOverrides) return undefined;
  return { ...settings, buttonShape, buttonStyle, buttonWidth, buttonCorners, surfaces, colorOverrides };
}

export function toSharedAppearance(settings: Appearance): SharedAppearance {
  return {
    version: settings.version,
    preset: settings.preset,
    accent: settings.accent,
    tint: settings.tint,
    colorOverrides: {
      light: { ...settings.colorOverrides.light },
      dark: { ...settings.colorOverrides.dark },
    },
    buttonShape: settings.buttonShape,
    buttonStyle: settings.buttonStyle,
    buttonWidth: settings.buttonWidth,
    buttonCorners: settings.buttonCorners,
    surfaces: settings.surfaces,
  };
}

export function mergeSharedAppearance(
  local: Appearance,
  shared?: SharedAppearance,
): Appearance {
  return {
    ...local,
    ...shared,
    mode: local.mode,
    textScale: local.textScale,
  };
}

export function readSharedAppearance(value: unknown): SharedAppearance | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  const appearance = readAppearance({
    ...fields,
    mode: DEFAULT_APPEARANCE.mode,
    textScale: DEFAULT_APPEARANCE.textScale,
  });
  return appearance ? toSharedAppearance(appearance) : undefined;
}

export function readRadius(value: string) {
  const radius = /^\d{1,2}$/.test(value) ? Number(value) : undefined;
  return isRadius(radius) ? radius : undefined;
}

const shapeRadii = { standard: undefined, square: 0, rounded: 12, pill: 999 } as const;
const buttonPadding = { standard: undefined, compact: 8, wide: 26 } as const;

export function buttonGeometry(settings: Appearance) {
  const radius = settings.buttonShape === "custom" ? undefined : shapeRadii[settings.buttonShape];
  const corners = settings.buttonShape === "custom" ? settings.buttonCorners : radius === undefined ? undefined : {
    topLeft: radius, topRight: radius, bottomLeft: radius, bottomRight: radius,
  };
  return { corners, padding: buttonPadding[settings.buttonWidth] };
}

export function readAppearanceCode(code: string) {
  if (code.length > 1024) return undefined;
  try {
    return readAppearance(JSON.parse(code) as unknown);
  } catch {
    return undefined; // Invalid input is explained beside the import field.
  }
}

export function readSharedAppearanceCode(code: string) {
  if (code.length > 1024) return undefined;
  try {
    const value: unknown = JSON.parse(code);
    const shared = readSharedAppearance(value);
    if (shared) return shared;
    const appearance = readAppearance(value);
    return appearance ? toSharedAppearance(appearance) : undefined;
  } catch {
    return undefined;
  }
}

function channels(hex: string) {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

function mix(base: string, tint: string, strength: number) {
  const target = channels(tint);
  return `#${channels(base).map((value, index) => Math.round(value + (target[index] - value) * strength)
    .toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color: string) {
  const [r, g, b] = channels(color).map((part) => {
    const component = part / 255;
    return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastTextColor(background: string): "#000000" | "#ffffff" {
  return luminance(background) > 0.179 ? "#000000" : "#ffffff";
}

const RAINBOW_CHROMA = 0.16;
const RAINBOW_LIGHTNESS = { light: 0.42, dark: 0.9 } as const;

function oklchLinearRgb(lightness: number, chroma: number, hue: number) {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function oklchToHex(lightness: number, hue: number): `#${string}` {
  let minChroma = 0;
  let maxChroma = RAINBOW_CHROMA;
  // Preserve OKLCH lightness and hue while reducing chroma to fit the sRGB gamut.
  for (let iteration = 0; iteration < 16; iteration += 1) {
    const chroma = (minChroma + maxChroma) / 2;
    const channels = oklchLinearRgb(lightness, chroma, hue);
    if (channels.every((channel) => channel >= 0 && channel <= 1)) {
      minChroma = chroma;
    } else {
      maxChroma = chroma;
    }
  }

  const channels = oklchLinearRgb(lightness, minChroma, hue);
  return `#${channels.map((channel) => {
    const srgb = channel <= 0.0031308
      ? channel * 12.92
      : 1.055 * channel ** (1 / 2.4) - 0.055;
    return Math.round(srgb * 255).toString(16).padStart(2, "0");
  }).join("")}`;
}

export function rainbowIdentityColor(identity: string, mode: "light" | "dark") {
  let hash = 2166136261;
  for (let index = 0; index < identity.length; index += 1) {
    hash = Math.imul(hash ^ identity.charCodeAt(index), 16777619);
  }
  const hue = (hash >>> 0) % 360;
  return oklchToHex(RAINBOW_LIGHTNESS[mode], hue);
}

export function appearanceColors(appearance: Appearance, mode: "light" | "dark") {
  const base = brandColors[mode];
  const preset = appearance.preset === "custom" ? appearance : APPEARANCE_PRESETS[appearance.preset];
  const accent = appearance.preset === "campus" ? base.accent : preset.accent;
  const tint = appearance.preset === "campus" ? base.backgroundSelected : preset.tint;
  const generated = appearance.preset === "campus" ? base : {
    ...base,
    accent,
    accentContrast: contrastTextColor(accent),
    backgroundElement: mix(base.background, tint, mode === "dark" ? 0.16 : 0.12),
    backgroundSecondary: mix(base.background, tint, 0.08),
    backgroundSelected: mix(base.background, tint, 0.25),
  };
  return {
    ...generated,
    ...appearance.colorOverrides[mode],
    accent,
    accentContrast: contrastTextColor(accent),
  };
}
