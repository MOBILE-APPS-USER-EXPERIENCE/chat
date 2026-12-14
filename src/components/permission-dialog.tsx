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
 * In-app permission question before photos, location, microphone or files. "Immer" is the main
 * button; the other choices sit above it. "Abbrechen" (or closing the sheet) stores nothing.
 */
export default function PermissionDialog({ area, onChoose, onCancel }: Readonly<{
  area: PermissionArea | null;
  onChoose: (choice: PermissionChoice) => void;
  onCancel: () => void;
}>) {
  if (area === null) return null;
  const info = PERMISSION_INFO[area];
  // "Immer" is the confirm button; "Nur einmal" reads better without the profile hint here.
  const others = choicesFor(area).filter((choice) => choice !== "always");

  return (
    <ConfirmDialog
      visible
      title={info.title}
      message={`Campus Connect möchte ${info.object} zugreifen: ${info.purpose}.`}
      confirmLabel={CHOICE_LABEL.always}
      cancelLabel="Abbrechen"
      destructive={false}
      onConfirm={() => onChoose("always")}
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
