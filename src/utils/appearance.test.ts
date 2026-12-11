import {
  appearanceColors, brandColors, buttonGeometry, DEFAULT_APPEARANCE, rainbowIdentityColor, readAppearanceCode,
  mergeSharedAppearance, readHex, readRadius, readSharedAppearance, readSharedAppearanceCode, toSharedAppearance,
} from "./appearance";

describe("appearance codes", () => {
  it("round-trips a custom theme and keeps the accent readable", () => {
    const theme = {
      ...DEFAULT_APPEARANCE,
      mode: "dark" as const,
      preset: "custom" as const,
      textScale: 1.3 as const,
      accent: "#ffff00",
      tint: "#08ac52",
      buttonShape: "custom" as const,
      buttonWidth: "wide" as const,
      buttonStyle: "outline" as const,
      buttonCorners: { topLeft: 0, topRight: 19, bottomLeft: 27, bottomRight: 3 },
      surfaces: { fieldRadius: 12, cardRadius: 16, bubbleRadius: 24, avatarRadius: 0 },
    };
    expect(readAppearanceCode(JSON.stringify(theme))).toEqual(theme);
    const colors = appearanceColors(theme, "dark");
    expect(colors.accent).toBe("#ffff00");
    expect(colors.accentContrast).toBe("#000000");
    expect(colors.backgroundSelected).not.toBe(brandColors.dark.backgroundSelected);
    expect(appearanceColors({ ...theme, accent: "#000000" }, "dark").accentContrast).toBe("#ffffff");
  });

  it("validates colors and rejects codes with unknown settings", () => {
    expect(readHex(" #ABCDEF ")).toBe("#abcdef");
    expect(readHex("#abc")).toBeUndefined();
    expect(readAppearanceCode("not JSON")).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({ ...DEFAULT_APPEARANCE, mode: "auto" }))).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({ ...DEFAULT_APPEARANCE, textScale: 1.2 }))).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({ ...DEFAULT_APPEARANCE, version: 4 }))).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({ ...DEFAULT_APPEARANCE, buttonWidth: "unknown" }))).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({
      ...DEFAULT_APPEARANCE, buttonCorners: { ...DEFAULT_APPEARANCE.buttonCorners, topLeft: -1 },
    }))).toBeUndefined();
    expect(readRadius("80")).toBe(80);
    expect(readRadius("81")).toBeUndefined();
    expect(readRadius("")).toBeUndefined();
  });

  it("loads version 2 themes with default per-mode color overrides", () => {
    const versionTwo = {
      ...DEFAULT_APPEARANCE,
      version: 2,
      colorOverrides: undefined,
    };
    expect(readAppearanceCode(JSON.stringify(versionTwo))).toEqual(DEFAULT_APPEARANCE);
    expect(readSharedAppearance(versionTwo)).toMatchObject({
      version: 3,
      colorOverrides: { light: {}, dark: {} },
    });
  });

  it("loads version 1 themes with the default control shapes", () => {
    expect(readAppearanceCode(JSON.stringify({
      version: 1, mode: "light", preset: "custom", textScale: 1.15, accent: "#ffcc44", tint: "#334455",
    }))).toEqual({ ...DEFAULT_APPEARANCE, mode: "light", preset: "custom", textScale: 1.15, accent: "#ffcc44", tint: "#334455" });
  });

  it("keeps local mode and text scale out of shared appearance settings and codes", () => {
    const local = { ...DEFAULT_APPEARANCE, mode: "dark" as const, textScale: 1.3 as const };
    const shared = toSharedAppearance(local);
    expect(shared).not.toHaveProperty("mode");
    expect(shared).not.toHaveProperty("textScale");
    expect(readSharedAppearance({
      ...shared,
      mode: "light",
      textScale: 0.9,
    })).toEqual(shared);
    expect(readSharedAppearanceCode(JSON.stringify(local))).toEqual(shared);
    expect(readSharedAppearanceCode(JSON.stringify(shared))).toEqual(shared);
    expect(mergeSharedAppearance(local, { ...shared, preset: "forest" })).toEqual({
      ...local,
      ...shared,
      preset: "forest",
      mode: "dark",
      textScale: 1.3,
    });
  });

  it("rejects invalid shared appearance values", () => {
    expect(readSharedAppearance({ ...toSharedAppearance(DEFAULT_APPEARANCE), buttonWidth: "unknown" }))
      .toBeUndefined();
    expect(readSharedAppearanceCode("not JSON")).toBeUndefined();
    expect(readSharedAppearanceCode("x".repeat(1025))).toBeUndefined();
    expect(readAppearanceCode(JSON.stringify({
      ...DEFAULT_APPEARANCE,
      colorOverrides: { light: { text: "#fff" }, dark: {} },
    }))).toBeUndefined();
  });

  it("maps presets and individual corners to theme values", () => {
    expect(buttonGeometry({ ...DEFAULT_APPEARANCE, buttonShape: "square" }).corners?.topRight).toBe(0);
    expect(buttonGeometry({ ...DEFAULT_APPEARANCE, buttonShape: "pill" }).corners?.bottomLeft).toBe(999);
    expect(buttonGeometry({ ...DEFAULT_APPEARANCE, buttonShape: "custom" }).corners).toEqual({
      topLeft: 4, topRight: 20, bottomLeft: 20, bottomRight: 4,
    });
  });

  it("preserves the Campus palette for both modes", () => {
    expect(appearanceColors(DEFAULT_APPEARANCE, "light")).toEqual(brandColors.light);
    expect(appearanceColors(DEFAULT_APPEARANCE, "dark")).toEqual(brandColors.dark);
  });

  it("applies independent light and dark color overrides while deriving accent contrast", () => {
    const appearance = {
      ...DEFAULT_APPEARANCE,
      preset: "custom" as const,
      accent: "#ffff00",
      colorOverrides: {
        light: { text: "#112233", background: "#ffffff", error: "#ff0000" },
        dark: { text: "#ddeeff", background: "#001122", error: "#ffaaaa" },
      },
    };

    expect(appearanceColors(appearance, "light")).toMatchObject({
      text: "#112233",
      background: "#ffffff",
      error: "#ff0000",
      accentContrast: "#000000",
    });
    expect(appearanceColors(appearance, "dark")).toMatchObject({
      text: "#ddeeff",
      background: "#001122",
      error: "#ffaaaa",
      accentContrast: "#000000",
    });
  });

  it("assigns stable rainbow colors to identities in both modes", () => {
    const lightColor = rainbowIdentityColor("alice-hash", "light");
    const darkColor = rainbowIdentityColor("alice-hash", "dark");

    expect(rainbowIdentityColor("alice-hash", "light")).toBe(lightColor);
    expect(lightColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(darkColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(lightColor).not.toBe(darkColor);
    expect(rainbowIdentityColor("bob-hash", "light")).not.toBe(lightColor);
  });
});
