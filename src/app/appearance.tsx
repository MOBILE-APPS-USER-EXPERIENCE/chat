import AppearanceGallery from "@/components/appearance-gallery";
import { Button, Input, TextArea } from "@/components/controls";
import { useSharedImage } from "@/hooks/use-shared-images";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import AppearanceTestChat from "@/components/appearance-test-chat";
import Header from "@/components/header";
import { Check, CloudUpload, Compass, User } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { useAdminState } from "@/hooks/use-admin";
import { useAppearance } from "@/hooks/use-appearance";
import { adminService } from "@/messaging/runtime";
import {
  APPEARANCE_COLOR_LABELS,
  APPEARANCE_PRESETS,
  BUTTON_SHAPES,
  BUTTON_STYLES,
  BUTTON_WIDTHS,
  CORNER_LABELS,
  MAX_RADIUS,
  readSharedAppearanceCode,
  readHex,
  readRadius,
  SURFACE_LABELS,
  appearanceColors,
  toSharedAppearance,
  type Appearance,
  type AppearanceColorKey,
  type ButtonCorners,
  type PaletteMode,
  type SurfaceCorners,
} from "@/utils/appearance";
import { router } from "expo-router";

const presets = Object.keys(APPEARANCE_PRESETS) as (keyof typeof APPEARANCE_PRESETS)[];
const corners = Object.keys(CORNER_LABELS) as (keyof ButtonCorners)[];
const surfaces = Object.keys(SURFACE_LABELS) as (keyof SurfaceCorners)[];
const colorKeys = Object.keys(APPEARANCE_COLOR_LABELS) as AppearanceColorKey[];

const steps = [
  { title: "Farben", description: "Wähle eine Farbpalette oder stimme Akzent- und Nachrichtenfarben individuell ab.", Icon: Compass },
  { title: "Form & Stil", description: "Gestalte Knöpfe und Ecken. Probiere deine Knopfform direkt an „Senden“ aus.", Icon: Check },
  { title: "Galerie", description: "Füge Profilbilder und Chat-Hintergründe hinzu. Tippe auf ein Bild, um es im Testchat anzusehen.", Icon: User },
  { title: "Theme anwenden", description: "Veröffentliche das Design im Admin-Systemchat, damit alle Clients es beim nächsten Sync übernehmen.", Icon: CloudUpload },
] as const;

export default function AppearanceScreen() {
  const { isAdmin, loading: adminLoading, error: adminError } = useAdminState();
  const {
    settings, applyShared: setSharedDraft, commitShared, clearSharedDraft, ready, failed, font,
  } = useAppearance();
  const [accentDraft, setAccentDraft] = useState<string>();
  const [tintDraft, setTintDraft] = useState<string>();
  const [colorDrafts, setColorDrafts] = useState<
    Record<PaletteMode, Partial<Record<AppearanceColorKey, string>>>
  >({ light: {}, dark: {} });
  const [paletteMode, setPaletteMode] = useState<PaletteMode>("light");
  const [importCode, setImportCode] = useState("");
  const [importFeedback, setImportFeedback] = useState<"invalid" | "applied">();
  const [publishError, setPublishError] = useState<string>();
  const [publishFeedback, setPublishFeedback] = useState<string>();
  const [publishing, setPublishing] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [step, setStep] = useState(0);
  const stepScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [avatarImageId, setAvatarImageId] = useState<string>();
  const [chatImage, setChatImage] = useState<string>();
  const avatarImage = useSharedImage(avatarImageId);
  const [textBackground, setTextBackground] = useState("");
  const textBackgroundColor = readHex(textBackground);
  const currentStep = steps[step];

  useEffect(() => () => clearSharedDraft(), [clearSharedDraft]);

  useEffect(() => {
    stepScroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  const headingSize = font(FontSize.large);
  const detailSize = font(FontSize.medium);

  function updateSharedAppearance(value: Appearance) {
    setPublishError(undefined);
    setPublishFeedback(undefined);
    setSharedDraft(value);
  }

  function selectPreset(preset: keyof typeof APPEARANCE_PRESETS | "custom") {
    setAccentDraft(undefined);
    setTintDraft(undefined);
    setColorDrafts({ light: {}, dark: {} });
    const colors = preset === "custom" ? settings : APPEARANCE_PRESETS[preset];
    updateSharedAppearance({
      ...settings,
      preset,
      accent: colors.accent,
      tint: colors.tint,
      colorOverrides: preset === "custom" ? settings.colorOverrides : { light: {}, dark: {} },
    });
  }

  function updateColor(field: "accent" | "tint", draft: string) {
    setPublishError(undefined);
    setPublishFeedback(undefined);
    if (field === "accent") setAccentDraft(draft);
    else setTintDraft(draft);
    const color = readHex(draft);
    if (color) updateSharedAppearance({ ...settings, [field]: color });
  }

  function updatePaletteColor(key: AppearanceColorKey, draft: string) {
    setPublishError(undefined);
    setPublishFeedback(undefined);
    setColorDrafts((current) => ({
      ...current,
      [paletteMode]: { ...current[paletteMode], [key]: draft },
    }));
    const color = readHex(draft);
    if (!color) return;
    updateSharedAppearance({
      ...settings,
      colorOverrides: {
        ...settings.colorOverrides,
        [paletteMode]: { ...settings.colorOverrides[paletteMode], [key]: color },
      },
    });
  }

  function importAppearance() {
    const imported = readSharedAppearanceCode(importCode);
    if (!imported) {
      setImportFeedback("invalid");
      return;
    }
    setAccentDraft(undefined);
    setTintDraft(undefined);
    setColorDrafts({ light: {}, dark: {} });
    updateSharedAppearance({ ...settings, ...imported });
    setImportCode("");
    setImportFeedback("applied");
  }

  async function publishAppearance() {
    const shared = toSharedAppearance(settings);
    setPublishing(true);
    setPublishError(undefined);
    setPublishFeedback(undefined);
    try {
      await adminService.setSetting("appearance", shared);
      commitShared(shared);
      setPublishFeedback("Theme zur Übertragung vorgemerkt. Andere Clients übernehmen es nach erfolgreicher Synchronisierung.");
    } catch {
      setPublishError("Das Theme konnte nicht für alle Clients veröffentlicht werden.");
    } finally {
      setPublishing(false);
    }
  }

  if (adminLoading) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Theming-Baukasten" />
        <YStack flex={1} items="center" justify="center">
          <Spinner size="large" color="accent" />
        </YStack>
      </YStack>
    );
  }

  if (!isAdmin) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Theming-Baukasten" />
        <YStack flex={1} items="center" justify="center" px={Spacing.four}>
          <Text role={adminError ? "alert" : undefined} color={adminError ? "error" : "textSecondary"}>
            {adminError ?? "Der Admin-Bereich ist für dein Konto nicht verfügbar."}
          </Text>
          <Button mt={Spacing.two} onPress={() => router.back()}>Zurück</Button>
        </YStack>
      </YStack>
    );
  }


  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Theming-Baukasten" showSeparator />
      {!ready ? <Spinner /> : (
        <>
          <YStack w="100%" maxW={680} self="center" px={Spacing.three} py={Spacing.two} gap={Spacing.two}>
            <AppearanceTestChat avatarImage={avatarImage} chatImage={chatImage} textBackgroundColor={textBackgroundColor} />
            <XStack gap={Spacing.one} justify="space-between">
              {steps.map(({ title, Icon }, index) => (
                <YStack key={title} flex={1} minW={0} items="center" gap={Spacing.one}>
                  <Button aria-label={title} aria-pressed={step === index} size="sm"
                    backgroundColor={step === index ? "accent" : "backgroundElement"}
                    icon={<Icon color={step === index ? "accentContrast" : "text"} size={20} aria-hidden />}
                    onPress={() => setStep(index)} />
                  <Text text="center" color="text" fontSize={font(FontSize.small)}>{title}</Text>
                </YStack>
              ))}
            </XStack>
          </YStack>
          <ScrollView ref={stepScroll} flex={1} keyboardShouldPersistTaps="handled">
            <YStack w="100%" maxW={680} self="center" p={Spacing.three} gap={Spacing.three}>
              <YStack gap={Spacing.one}>
                <Text role="heading" color="text" fontSize={headingSize} fontWeight="700">
                  {step + 1} von {steps.length} · {currentStep.title}
                </Text>
                <Text color="textSecondary" fontSize={detailSize}>{currentStep.description}</Text>
              </YStack>
              {step === 0 && (
                <YStack gap={Spacing.three}>
                  <YStack gap={Spacing.two}>
                    <Text color="text" fontSize={headingSize} fontWeight="700">Farben</Text>
                    <XStack flexWrap="wrap" gap={Spacing.two}>
                      {presets.map((preset) => (
                        <Button key={preset} aria-pressed={settings.preset === preset}
                          fontSize={detailSize} color="text"
                          backgroundColor={settings.preset === preset ? "backgroundSelected" : "backgroundElement"}
                          icon={<YStack w={12} h={12} rounded={12} backgroundColor={APPEARANCE_PRESETS[preset].accent} />}
                          onPress={() => selectPreset(preset)}>
                          {APPEARANCE_PRESETS[preset].label}
                        </Button>
                      ))}
                      <Button aria-pressed={settings.preset === "custom"} fontSize={detailSize} color="text"
                        backgroundColor={settings.preset === "custom" ? "backgroundSelected" : "backgroundElement"}
                        onPress={() => selectPreset("custom")}>
                        Eigene Farben
                      </Button>
                    </XStack>
                    {settings.preset === "custom" && (
                      <YStack gap={Spacing.two}>
                        <ColorField label="Akzentfarbe" value={accentDraft ?? settings.accent}
                          fontSize={detailSize} onChange={(value) => updateColor("accent", value)} />
                        <ColorField label="Farbe der Nachrichtenblasen" value={tintDraft ?? settings.tint}
                          fontSize={detailSize} onChange={(value) => updateColor("tint", value)} />
                        <YStack gap={Spacing.two}>
                          <Text color="text" fontSize={detailSize} fontWeight="600">Weitere Farben</Text>
                          <Text color="textSecondary" fontSize={detailSize}>
                            Passe die Farbwerte getrennt für helle und dunkle Darstellung an.
                          </Text>
                          <XStack flexWrap="wrap" gap={Spacing.two}>
                            {(["light", "dark"] as const).map((mode) => (
                              <Button key={mode} aria-pressed={paletteMode === mode}
                                fontSize={detailSize}
                                backgroundColor={paletteMode === mode ? "accent" : "backgroundElement"}
                                color={paletteMode === mode ? "accentContrast" : "text"}
                                onPress={() => setPaletteMode(mode)}>
                                {mode === "light" ? "Hell" : "Dunkel"}
                              </Button>
                            ))}
                          </XStack>
                          {colorKeys.map((key) => (
                            <ColorField key={key} label={APPEARANCE_COLOR_LABELS[key]}
                              value={colorDrafts[paletteMode][key] ?? appearanceColors(settings, paletteMode)[key]}
                              fontSize={detailSize}
                              onChange={(value) => updatePaletteColor(key, value)} />
                          ))}
                          <Text color="textSecondary" fontSize={detailSize}>
                            Die Kontrastfarbe von Akzentflächen wird automatisch berechnet.
                          </Text>
                        </YStack>
                      </YStack>
                    )}
                  </YStack>
                </YStack>
              )}
              {step === 1 && (
                <YStack gap={Spacing.three}>
                  <AppearanceOptions label="Knopfform" options={BUTTON_SHAPES}
                    value={settings.buttonShape} fontSize={detailSize}
                    onChange={(buttonShape) => updateSharedAppearance({ ...settings, buttonShape })} />
                  {settings.buttonShape === "custom" && (
                    <XStack flexWrap="wrap" gap={Spacing.two}>
                      {corners.map((corner) => (
                        <RadiusField key={corner} label={CORNER_LABELS[corner]}
                          value={settings.buttonCorners[corner]} fontSize={detailSize}
                          onChange={(radius) => updateSharedAppearance({
                            ...settings, buttonCorners: { ...settings.buttonCorners, [corner]: radius },
                          })} />
                      ))}
                    </XStack>
                  )}
                  <AppearanceOptions label="Knopfstil" options={BUTTON_STYLES}
                    value={settings.buttonStyle} fontSize={detailSize}
                    onChange={(buttonStyle) => updateSharedAppearance({ ...settings, buttonStyle })} />
                  <AppearanceOptions label="Knopfbreite" options={BUTTON_WIDTHS}
                    value={settings.buttonWidth} fontSize={detailSize}
                    onChange={(buttonWidth) => updateSharedAppearance({ ...settings, buttonWidth })} />
                  <YStack gap={Spacing.two}>
                    <Text color="text" fontSize={detailSize} fontWeight="600">Weitere Eckenradien</Text>
                    <XStack flexWrap="wrap" gap={Spacing.two}>
                      {surfaces.map((surface) => (
                        <RadiusField key={surface} label={SURFACE_LABELS[surface]}
                          value={settings.surfaces[surface]} fontSize={detailSize}
                          onChange={(radius) => updateSharedAppearance({
                            ...settings, surfaces: { ...settings.surfaces, [surface]: radius },
                          })} />
                      ))}
                    </XStack>
                  </YStack>
                </YStack>
              )}
              <YStack display={step === 2 ? "flex" : "none"} gap={Spacing.three}>
                <AppearanceGallery previews={{ avatar: avatarImageId, background: chatImage }}
                  onPreview={(kind, image) => {
                    if (kind === "avatar") setAvatarImageId(image);
                    else setChatImage(image);
                  }} />
                <YStack gap={Spacing.one}>
                  <Text color="text" fontSize={detailSize} fontWeight="600">Texthintergrund</Text>
                  <Input aria-label="Farbe des Texthintergrunds" placeholder="#RRGGBB"
                    value={textBackground} onChangeText={setTextBackground} maxLength={7}
                    autoCapitalize="none" autoCorrect={false} color="text" fontSize={detailSize} />
                  <Text color={textBackground && !textBackgroundColor ? "error" : "textSecondary"} fontSize={detailSize}>
                    {textBackground && !textBackgroundColor
                      ? "Gib einen HEX-Farbwert ein, zum Beispiel #fff3cc."
                      : "Lass das Feld frei, um den Standard zu verwenden."}
                  </Text>
                </YStack>
              </YStack>
              {step === 3 && (
                <YStack gap={Spacing.two}>
                  <Button self="flex-start" fontSize={detailSize} aria-expanded={showShare}
                    onPress={() => setShowShare(!showShare)}>
                    {showShare ? "Theme-Code ausblenden" : "Theme-Code anzeigen"}
                  </Button>
                  {showShare && (
                    <YStack gap={Spacing.one}>
                      <Text color="textSecondary" fontSize={detailSize}>
                        Der Code enthält das gemeinsame Design, nicht deinen Farbmodus oder deine Schriftgröße.
                      </Text>
                      <TextArea readOnly selectTextOnFocus aria-label="Theme-Code zum Teilen"
                        value={JSON.stringify(toSharedAppearance(settings))} color="text" backgroundColor="backgroundElement"
                        fontFamily="mono" fontSize={detailSize} minH={Spacing.twelve} />
                    </YStack>
                  )}
                  <TextArea aria-label="Theme-Code zum Importieren" placeholder="Theme-Code einfügen"
                    value={importCode} maxLength={1024} color="text" fontSize={detailSize}
                    onChangeText={(value) => {
                      setImportCode(value);
                      setImportFeedback(undefined);
                    }} />
                  <Button self="flex-start" fontSize={detailSize} disabled={!importCode.trim()} onPress={importAppearance}>
                    Theme übernehmen
                  </Button>
                  {importFeedback && (
                    <Text aria-live="polite" fontSize={detailSize}
                      color={importFeedback === "invalid" ? "error" : "text"}>
                      {importFeedback === "invalid"
                        ? "Der Theme-Code ist ungültig."
                        : "Vorschau aktualisiert. Zum Teilen mit allen Clients veröffentlichen."}
                    </Text>
                  )}
                  <Button self="flex-start" fontSize={detailSize} disabled={publishing}
                    onPress={() => void publishAppearance()}>
                    {publishing ? "Wird veröffentlicht …" : "Für alle Clients anwenden"}
                  </Button>
                  {!!publishError && <Text role="alert" color="error">{publishError}</Text>}
                  {!!publishFeedback && <Text aria-live="polite" color="textSecondary">{publishFeedback}</Text>}
                </YStack>
              )}
              <XStack gap={Spacing.two} flexWrap="wrap">
                {step > 0 && <Button onPress={() => setStep(step - 1)}>Zurück</Button>}
                {step < steps.length - 1 ? (
                  <Button onPress={() => setStep(step + 1)}>Weiter</Button>
                ) : (
                  <Button onPress={() => router.canGoBack() ? router.back() : router.replace("/profile")}>Fertig</Button>
                )}
              </XStack>
              {failed && (
                <Text role="alert" color="error" fontSize={detailSize}>
                  Die Einstellungen konnten nicht geladen oder gespeichert werden.
                </Text>
              )}
            </YStack>
          </ScrollView>
        </>
      )}
    </YStack>
  );
}

function AppearanceOptions<T extends string>({ label, options, value, fontSize, onChange }: Readonly<{
  label: string;
  options: Record<T, string>;
  value: T;
  fontSize: number;
  onChange: (value: T) => void;
}>) {
  return (
    <YStack gap={Spacing.two}>
      <Text color="text" fontSize={fontSize} fontWeight="600">{label}</Text>
      <XStack flexWrap="wrap" gap={Spacing.two}>
        {(Object.keys(options) as T[]).map((option) => (
          <Button key={option} aria-pressed={option === value} fontSize={fontSize}
            backgroundColor={option === value ? "backgroundSelected" : "backgroundElement"}
            color="text" onPress={() => onChange(option)}>
            {options[option]}
          </Button>
        ))}
      </XStack>
    </YStack>
  );
}

function RadiusField({ label, value, fontSize, onChange }: Readonly<{
  label: string;
  value: number;
  fontSize: number;
  onChange: (value: number) => void;
}>) {
  const [draft, setDraft] = useState<string>();
  const invalid = draft !== undefined && readRadius(draft) === undefined;

  return (
    <YStack gap={Spacing.one} minW={130} flex={1}>
      <Text color="text" fontSize={fontSize}>{label}</Text>
      <Input aria-label={label} inputMode="numeric" maxLength={2} value={draft ?? String(value)}
        aria-invalid={invalid} color="text" fontSize={fontSize}
        onChangeText={(text) => {
          setDraft(text);
          const radius = readRadius(text);
          if (radius !== undefined) onChange(radius);
        }}
        onBlur={() => setDraft(undefined)} />
      {invalid && <Text color="error" fontSize={fontSize}>0 bis {MAX_RADIUS}</Text>}
    </YStack>
  );
}

function ColorField({ label, value, fontSize, onChange }: Readonly<{
  label: string;
  value: string;
  fontSize: number;
  onChange: (value: string) => void;
}>) {
  return (
    <YStack gap={Spacing.one}>
      <Text color="text" fontSize={fontSize}>{label}</Text>
      <Input aria-label={label} value={value} onChangeText={onChange} maxLength={7}
        autoCapitalize="none" autoCorrect={false} color="text" fontSize={fontSize} />
      {!readHex(value) && (
        <Text color="error" fontSize={fontSize}>Gib einen HEX-Farbwert ein, zum Beispiel #147858.</Text>
      )}
    </YStack>
  );
}
