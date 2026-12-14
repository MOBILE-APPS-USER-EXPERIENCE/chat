import { useState } from "react";
import { Label, ScrollView, Spinner, Text, YStack } from "tamagui";

import Header from "@/components/header";
import OptionSelect from "@/components/option-select";
import { FontSize, Spacing } from "@/config/layout";
import { useAppPermissions } from "@/hooks/use-app-permissions";
import {
  CHOICE_LABEL,
  choicesFor,
  currentChoice,
  PERMISSION_AREAS,
  PERMISSION_INFO,
  type PermissionArea,
  type PermissionChoice,
} from "@/utils/app-permissions";

/**
 * "Profil → Berechtigungen": the in-app permission per area. The system permission of the
 * device or browser comes on top and is changed in the device settings.
 */
export default function PermissionsScreen() {
  const { stored, sessionGrants, loading, error, setChoice } = useAppPermissions();
  const [saveError, setSaveError] = useState<string>();

  function change(area: PermissionArea, choice: PermissionChoice) {
    setSaveError(undefined);
    setChoice(area, choice).catch((caughtError: unknown) => {
      console.warn("Saving a permission failed.", caughtError);
      setSaveError("Die Berechtigung konnte nicht gespeichert werden.");
    });
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Berechtigungen" />
      {loading ? (
        <YStack flex={1} items="center" justify="center"><Spinner size="large" color="accent" /></YStack>
      ) : (
        <ScrollView>
          <YStack px={Spacing.four} pb={Spacing.four} gap={Spacing.four}>
            {(error ?? saveError) && <Text role="alert" color="error">{error ?? saveError}</Text>}
            {PERMISSION_AREAS.map((area) => (
              <YStack key={area} gap={Spacing.one}>
                <Label htmlFor={`permission-${area}`}>{PERMISSION_INFO[area].title}</Label>
                <Text color="textSecondary" fontSize={FontSize.small}>{PERMISSION_INFO[area].purpose}</Text>
                <OptionSelect
                  id={`permission-${area}`}
                  value={currentChoice(area, stored, sessionGrants)}
                  options={choicesFor(area).map((choice) => ({ value: choice, label: CHOICE_LABEL[choice] }))}
                  placeholder="Auswählen"
                  onValueChange={(choice) => change(area, choice)}
                />
              </YStack>
            ))}
            <Text color="textSecondary" fontSize={FontSize.small}>
              Zusätzlich fragt beim ersten Mal dein Gerät bzw. Browser. Hast du dort abgelehnt, ändere
              es in den Geräte- oder Browsereinstellungen.
            </Text>
          </YStack>
        </ScrollView>
      )}
    </YStack>
  );
}
