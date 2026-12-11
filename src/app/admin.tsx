import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useAdminState } from "@/hooks/use-admin";
import { useAppearance } from "@/hooks/use-appearance";
import { useProfileAvatarImages } from "@/hooks/use-profile-avatar-images";
import { useProfiles } from "@/hooks/use-profiles";
import { adminService } from "@/messaging/runtime";
import type { ProfileRow } from "@/storage/types";

type AdminToDemote = { userid: string; name: string };

function profileName(userid: string, profiles: readonly ProfileRow[]): string {
  const profile = profiles.find((row) => row.userid.toLowerCase() === userid.toLowerCase());
  return profile?.nickname?.trim() || profile?.fullname?.trim() || userid;
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

export default function AdminScreen() {
  const { isAdmin, admins, loading, error: adminError } = useAdminState();
  const { profiles } = useProfiles();
  const avatarUserids = useMemo(() => admins.map((admin) => admin.userid), [admins]);
  const { images: avatarImages, error: avatarError } = useProfileAvatarImages(avatarUserids);
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [settingsError, setSettingsError] = useState<string>();
  const [busyUserid, setBusyUserid] = useState<string>();
  const [mutationError, setMutationError] = useState<string>();
  const [demotion, setDemotion] = useState<AdminToDemote>();
  const adminUserids = new Set(admins.map((admin) => admin.userid.toLowerCase()));
  const candidates = profiles.filter((profile) => !adminUserids.has(profile.userid.toLowerCase()));
  const { font } = useAppearance();

  useEffect(() => {
    if (loading || !isAdmin) return;
    let active = true;
    void adminService.getSettings().then((rows) => {
      if (active) setSettings(rows);
    }).catch(() => {
      if (active) setSettingsError("Die Einstellungen konnten nicht geladen werden.");
    });
    return () => { active = false; };
  }, [isAdmin, loading]);

  async function promote(userid: string) {
    setBusyUserid(userid);
    setMutationError(undefined);
    try {
      await adminService.promote(userid);
    } catch {
      setMutationError(`Der Admin-Status für ${userid} konnte nicht vergeben werden.`);
    } finally {
      setBusyUserid(undefined);
    }
  }

  async function demoteAdmin() {
    if (!demotion) return;
    setDemotion(undefined);
    setBusyUserid(demotion.userid);
    setMutationError(undefined);
    try {
      await adminService.demote(demotion.userid);
    } catch {
      setMutationError(`Der Admin-Status für ${demotion.userid} konnte nicht entzogen werden.`);
    } finally {
      setBusyUserid(undefined);
    }
  }

  if (loading) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Administration" />
        <YStack flex={1} items="center" justify="center">
          <Spinner size="large" color="accent" />
        </YStack>
      </YStack>
    );
  }

  if (!isAdmin) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Administration" />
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
      <Header title="Administration" />
      <ScrollView>
        <YStack w="100%" maxW={680} self="center" gap={Spacing.four} px={Spacing.four} py={Spacing.four}>
          <Button fontSize={font(16)} onPress={() => router.push("/appearance")}>
            Theming-Baukasten
          </Button>
          <YStack gap={Spacing.one}>
            <Text role="heading" color="text" fontWeight="700">Admins</Text>
            <Text color="textSecondary">
              Die aufgeführten Personen werden in dieser App als Admin angezeigt.
            </Text>
            {admins.map((admin) => {
              const name = profileName(admin.userid, profiles);
              const isOwner = admin.isOwner;
              return (
                <XStack key={admin.userid} items="center" gap={Spacing.two} py={Spacing.one}>
                  <Avatar
                    label={`Avatar für ${name}`}
                    placeholder={initials(name)}
                    image={avatarImages[admin.userid.toLowerCase()]}
                  />
                  <YStack flex={1} minW={0}>
                    <Text color="text" fontWeight="600" numberOfLines={1}>{name}</Text>
                    <Text color="textSecondary" numberOfLines={1}>
                      {isOwner ? "Eigentümer · kann nicht herabgestuft werden" : "Admin"}
                    </Text>
                  </YStack>
                  {!isOwner && (
                    <Button
                      variant="outlined"
                      disabled={busyUserid !== undefined}
                      onPress={() => setDemotion({ userid: admin.userid, name })}
                    >
                      Admin entfernen
                    </Button>
                  )}
                </XStack>
              );
            })}
          </YStack>

          <YStack gap={Spacing.one}>
            <Text role="heading" color="text" fontWeight="700">Admin ernennen</Text>
            {candidates.length === 0 ? (
              <Text color="textSecondary">Keine weiteren Profile verfügbar.</Text>
            ) : candidates.map((profile) => {
              const name = profile.nickname?.trim() || profile.fullname?.trim() || profile.userid;
              return (
                <XStack key={profile.userid} items="center" gap={Spacing.two} py={Spacing.one}>
                  <Avatar
                    label={`Avatar für ${name}`}
                    placeholder={initials(name)}
                  />
                  <YStack flex={1} minW={0}>
                    <Text color="text" fontWeight="600" numberOfLines={1}>{name}</Text>
                    <Text color="textSecondary" numberOfLines={1}>{profile.userid}</Text>
                  </YStack>
                  <Button disabled={busyUserid !== undefined} onPress={() => void promote(profile.userid)}>
                    Ernennen
                  </Button>
                </XStack>
              );
            })}
          </YStack>

          {!!mutationError && <Text role="alert" color="error">{mutationError}</Text>}
          {!!avatarError && <Text role="alert" color="error">{avatarError}</Text>}

          <YStack gap={Spacing.one}>
            <Text role="heading" color="text" fontWeight="700">Einstellungen</Text>
            {settingsError ? (
              <Text role="alert" color="error">{settingsError}</Text>
            ) : settings === null ? (
              <Spinner size="small" color="accent" />
            ) : Object.keys(settings).length === 0 ? (
              <Text color="textSecondary">Zurzeit sind keine Einstellungen hinterlegt.</Text>
            ) : Object.entries(settings).map(([key, value]) => (
              <Text key={key} color="text">{`${key}: ${JSON.stringify(value)}`}</Text>
            ))}
          </YStack>
        </YStack>
      </ScrollView>
      <ConfirmDialog
        visible={demotion !== undefined}
        title="Admin entfernen"
        message={demotion ? `Möchtest du den Admin-Status von ${demotion.name} entfernen?` : ""}
        confirmLabel="Entfernen"
        onConfirm={() => void demoteAdmin()}
        onCancel={() => setDemotion(undefined)}
      />
    </YStack>
  );
}
