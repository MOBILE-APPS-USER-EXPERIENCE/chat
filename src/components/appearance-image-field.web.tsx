import { useRef, useState } from "react";
import { Text, YStack } from "tamagui";

import { Button } from "@/components/controls";
import { CloudUpload } from "@/components/icons";
import { Spacing } from "@/config/layout";
import { prepareCatalogImage } from "@/utils/catalog-image-file";
import type { AppearanceImageFieldProps } from "./appearance-image-field";

const imageTypes = ["image/png", "image/jpeg", "image/webp"];
const maxImageSize = 4 * 1024 * 1024;

export default function AppearanceImageField({ label, disabled, maxDimension, output, onAdd }: AppearanceImageFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();

  async function choose(file: File) {
    setError(undefined);
    if (!imageTypes.includes(file.type) || file.size > maxImageSize) {
      setError("Wähle ein PNG-, JPG- oder WebP-Bild bis 4 MB.");
      return;
    }

    setReading(true);
    const source = URL.createObjectURL(file);
    try {
      if (output === "png") {
        await onAdd(await prepareCatalogImage(source, maxDimension), file.name);
      } else {
        const image = new Image();
        image.src = source;
        await image.decode();
        const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Bildbearbeitung nicht verfügbar");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        await onAdd(canvas.toDataURL("image/webp", 0.84), file.name);
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Das Bild konnte nicht veröffentlicht werden.");
    } finally {
      URL.revokeObjectURL(source);
      setReading(false);
    }
  }

  return (
    <YStack gap={Spacing.one}>
      <input ref={input} hidden type="file" accept={imageTypes.join(",")} aria-label={label}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void choose(file);
        }} />
      <Button self="flex-start" disabled={disabled || reading} icon={<CloudUpload size={16} aria-hidden />}
        onPress={() => input.current?.click()}>{reading ? "Bild wird hinzugefügt …" : label}</Button>
      {error && <Text role="alert" color="error">{error}</Text>}
    </YStack>
  );
}
