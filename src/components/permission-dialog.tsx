import { YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import { Spacing } from "@/config/layout";
import {
  CHOICE_LABEL,
  choicesFor,
  PERMISSION_INFO,
  type PermissionArea,
  type PermissionChoice,
} from "@/utils/app-permissions";

/**
 * In-app permission question before photos, location, microphone, files or camera. "Immer" is
 * the main button where supported; camera asks only once or refuses. "Abbrechen" stores nothing.
 */
export default function PermissionDialog({ area, onChoose, onCancel }: Readonly<{
  area: PermissionArea | null;
  onChoose: (choice: PermissionChoice) => void;
  onCancel: () => void;
}>) {
  if (area === null) return null;
  const info = PERMISSION_INFO[area];
  const choices = choicesFor(area);
  const camera = area === "camera";
  const confirmChoice: PermissionChoice = camera ? "once" : "always";
  const others = choices.filter((choice) => choice !== confirmChoice);
  const confirmLabel = camera ? "Nur einmal" : CHOICE_LABEL.always;

  return (
    <ConfirmDialog
      visible
      title={info.title}
      message={`Campus Connect möchte ${info.object} zugreifen: ${info.purpose}.`}
      confirmLabel={confirmLabel}
      cancelLabel="Abbrechen"
      destructive={false}
      onConfirm={() => onChoose(confirmChoice)}
      onCancel={onCancel}
    >
      <YStack gap={Spacing.two}>
        {others.map((choice) => (
          <Button key={choice} onPress={() => onChoose(choice)}
            {...(choice === "denied" ? { color: "error" as const } : {})}>
            {choice === "once" ? "Nur einmal" : CHOICE_LABEL[choice]}
          </Button>
        ))}
      </YStack>
    </ConfirmDialog>
  );
}
