import { launchImageLibraryAsync } from "expo-image-picker";
import { useState } from "react";
import { Text, YStack } from "tamagui";

import { Button } from "@/components/controls";
import { Spacing } from "@/config/layout";
import { prepareCatalogImage } from "@/utils/catalog-image-file";

export type AppearanceImageFieldProps = Readonly<{
  label: string;
  disabled?: boolean;
  maxDimension: number;
  output?: "png";
  onAdd: (image: string, name: string) => Promise<void>;
}>;

export default function AppearanceImageField({ label, disabled, maxDimension, output, onAdd }: AppearanceImageFieldProps) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();

  async function choose() {
    setError(undefined);
    setReading(true);
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ["images"] });
      const asset = result.assets?.[0];
      if (asset) await onAdd(await prepareCatalogImage(asset.uri, maxDimension), asset.fileName ?? "Bild");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Das Bild konnte nicht veröffentlicht werden.");
    } finally {
      setReading(false);
    }
  }

  if (output !== "png") return <Text color="textSecondary">{label} ist in der Web-App verfügbar.</Text>;

  return (
    <YStack gap={Spacing.one}>
      <Button self="flex-start" disabled={disabled || reading} onPress={() => void choose()}>{label}</Button>
      {error && <Text role="alert" color="error">{error}</Text>}
    </YStack>
  );
}
