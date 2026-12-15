import { AccessTokenField } from "@/components/auth/access-token-field";
import ConfirmDialog from "@/components/confirm-dialog";
import { Button, Input, TextArea } from "@/components/controls";
import ProfileAvatarEditor from "@/components/profile-avatar-editor";
import { session, useSession } from "@/session";
import { serverRequiresAccessToken } from "@/session/serverHeaders";
import { describeAuthError } from "@/utils/auth-error";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import Header from "@/components/header";
import SharedImageChoices from "@/components/shared-image-choices";
import { Spacing } from "@/config/layout";
import { useAdminState } from "@/hooks/use-admin";
import { useAppearance } from "@/hooks/use-appearance";
import { useProfileAvatarImages } from "@/hooks/use-profile-avatar-images";
import { useProfileImages } from "@/hooks/use-profile-images";
import { useOwnProfile } from "@/hooks/use-profile-system";
import { useAvatarImageId, useSharedImages } from "@/hooks/use-shared-images";
import { profileService } from "@/messaging/runtime";
import { triggerPrimaryButtonHaptic } from "@/utils/primary-button-haptic";
import {
  APPEARANCE_MODES,
  TEXT_SCALES,
  type AppearanceMode,
} from "@/utils/appearance";

const thumbnail: ImageStyle = { width: "100%", height: 72 };
const modeLabels: Record<AppearanceMode, string> = {
  system: "System",
  light: "Hell",
  dark: "Dunkel",
};

export default function ProfileScreen() {
  const [dialogVisible, setDialogVisible] = useState(false);
  const [localDataDialogVisible, setLocalDataDialogVisible] = useState(false);
  const [error, setError] = useState<string>();
  const sessionState = useSession();
  const [imagesOpen, setImagesOpen] = useState(false);
  const [backgroundsOpen, setBackgroundsOpen] = useState(false);
  const images = useProfileImages(sessionState.status === "signed_in" ? sessionState.account.id : undefined);
  const backgrounds = images;
  const pictures = useSharedImages();
  const ownHash = sessionState.status === "signed_in" ? sessionState.account.userHash : undefined;
  const avatar = useAvatarImageId(ownHash);
  const selfUserid = sessionState.status === "signed_in" ? sessionState.account.userid : undefined;
  const adminState = useAdminState(selfUserid);
  const ownProfile = useOwnProfile();
  const profileUserids = useMemo(() => selfUserid ? [selfUserid] : [], [selfUserid]);
  const profileAvatarImages = useProfileAvatarImages(profileUserids);
  const ownAvatar = selfUserid ? profileAvatarImages.images[selfUserid.toLowerCase()] : undefined;
  const [avatarOverride, setAvatarOverride] = useState<{ source?: string; image?: string }>();
  const { settings, applyLocalPreferences, failed: appearanceFailed, font } = useAppearance();
  const [statusDraft, setStatusDraft] = useState<{ source: string; value: string }>();
  const [bioDraft, setBioDraft] = useState<{ source: string; value: string }>();
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string>();
  const savedStatus = ownProfile.profile?.status ?? "";
  const savedBio = ownProfile.profile?.bio ?? "";
  const statusValue = statusDraft?.source === savedStatus ? statusDraft.value : savedStatus;
  const bioValue = bioDraft?.source === savedBio ? bioDraft.value : savedBio;
  const headerAvatar = avatarOverride && avatarOverride.source === ownAvatar
    ? avatarOverride.image
    : ownAvatar ?? images.avatar?.source;

  async function handleLogout() {
    setError(undefined);
    try {
      await session.logout();
    } catch (caughtError) {
      setError(describeAuthError(caughtError, "Logout fehlgeschlagen."));
    }
  }

  async function confirmDeleteAccount() {
    setDialogVisible(false);
    setError(undefined);
    try {
      await session.deregister();
    } catch (caughtError) {
      setError(
        describeAuthError(caughtError, "Account konnte nicht gelöscht werden."),
      );
    }
  }

  async function confirmDeleteLocalData() {
    setLocalDataDialogVisible(false);
    setError(undefined);
    try {
      await session.deleteLocalAccountData();
    } catch {
      setError("Lokale Daten konnten nicht gelöscht werden.");
    }
  }

  async function saveProfileMetadata(key: "status" | "bio", value: string) {
    setProfileBusy(true);
    setProfileError(undefined);
    try {
      await profileService.setOwnMetadata(key, value.trim());
    } catch {
      setProfileError(key === "status"
        ? "Der Status konnte nicht gespeichert werden."
        : "Die Bio konnte nicht gespeichert werden.");
    } finally {
      setProfileBusy(false);
    }
  }

  /**
   * Generates user initials based on the username from the session state.
   * It extracts the first letter of each word in the username, converts them to uppercase,
   * and joins them together.
   *
   * @returns {string} - The initials of the user, or '?' if the username is not available.
   */
  function getUserInitials(): string {
    if (sessionState?.status !== "signed_in") return "?";

    const username = sessionState?.account?.nickname ?? "?";

    // Match Unicode letters that are preceded by a non-letter or start of string
    const initials = username.match(/(?:^|[^\p{L}])(\p{L})/gu);
    return initials
      ? initials
        .map((match) => match.replaceAll(/[^\p{L}]/gu, ""))
        .join("")
        .toUpperCase()
      : "?";
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header
        title="Profil"
        avatar={{
          label: "Eigenes Profilbild",
          placeholder: getUserInitials(),
          userHash: ownHash,
          image: headerAvatar,
        }}
        showBackButton={false}
      />

      <ScrollView flex={1} keyboardShouldPersistTaps="handled">
        <YStack
          w="100%"
          maxW={680}
          self="center"
          items="center"
          gap={Spacing.two}
          px={Spacing.four}
          py={Spacing.four}
        >
          {sessionState?.status === "signed_in" && (
            <>
              <Text fontSize={font(16)} color="text">
                Willkommen,{" "}
                {sessionState?.account?.nickname ?? sessionState?.account?.userid}
                !
              </Text>
              <Text fontSize={font(16)} color="text">
                Dein Benutzername: {sessionState?.account?.userid}
              </Text>
              <Text fontSize={font(16)} color="text">
                Dein Einladungshash: {sessionState?.account?.userHash}
              </Text>

              <YStack w="100%" gap={Spacing.two} mt={Spacing.three}>
                <Text role="heading" color="text" fontSize={font(18)} fontWeight="700">
                  Profilangaben
                </Text>
                <Text color="textSecondary">
                  Status, Bio und Profilbild werden in System-Chats dieser App angezeigt.
                </Text>
                <ProfileAvatarEditor
                  image={ownAvatar}
                  placeholder={getUserInitials()}
                  onImageChange={(image) => setAvatarOverride({ source: ownAvatar, image })}
                />

                <Text color="text" fontSize={font(16)}>Status</Text>
                <Input
                  aria-label="Status"
                  value={statusValue}
                  onChangeText={(value) => setStatusDraft({ source: savedStatus, value })}
                  maxLength={80}
                  disabled={ownProfile.loading}
                  color="text"
                  backgroundColor="backgroundElement"
                />
                <Text color="textSecondary">{statusValue.length}/80</Text>
                <Button
                  disabled={ownProfile.loading || profileBusy || statusValue.trim() === savedStatus}
                  onPress={() => void saveProfileMetadata("status", statusValue)}
                >
                  Status speichern
                </Button>

                <Text color="text" fontSize={font(16)}>Bio</Text>
                <TextArea
                  aria-label="Bio"
                  value={bioValue}
                  onChangeText={(value) => setBioDraft({ source: savedBio, value })}
                  maxLength={500}
                  minH={Spacing.eight}
                  disabled={ownProfile.loading}
                  color="text"
                  backgroundColor="backgroundElement"
                />
                <Text color="textSecondary">{bioValue.length}/500</Text>
                <Button
                  disabled={ownProfile.loading || profileBusy || bioValue.trim() === savedBio}
                  onPress={() => void saveProfileMetadata("bio", bioValue)}
                >
                  Bio speichern
                </Button>
                {profileBusy && <Spinner size="small" color="accent" />}
                {!!profileError && <Text role="alert" color="error">{profileError}</Text>}
                {!!profileAvatarImages.error && (
                  <Text role="alert" color="error">{profileAvatarImages.error}</Text>
                )}
              </YStack>

              {serverRequiresAccessToken(sessionState.server.url) && (
                <YStack gap={Spacing.two} self="stretch" my={Spacing.three}>
                  <AccessTokenField
                    serverId={sessionState.server.id}
                    serverUrl={sessionState.server.url}
                    confirmRemoval
                  />
                </YStack>
              )}
            </>
          )}

          {pictures && (
            <Button aria-expanded={imagesOpen} fontSize={font(16)} onPress={() => setImagesOpen(!imagesOpen)}>
              Profilbild auswählen
            </Button>
          )}
          {imagesOpen && pictures && (
            <SharedImageChoices selected={avatar} onSelect={(image) => pictures.selectAvatar(image)} />
          )}
          <Button aria-expanded={backgroundsOpen} fontSize={font(16)} onPress={() => setBackgroundsOpen(!backgroundsOpen)}>
            Hintergrundbild auswählen
          </Button>
          {backgroundsOpen && backgrounds.current && (
            <YStack w="100%" gap={Spacing.two}>
              <ScrollView horizontal showsHorizontalScrollIndicator aria-label="Hintergrundbilder">
                <XStack gap={Spacing.two} p={Spacing.one}>
                  <Button aria-label="Hintergrundbild: Standard" aria-pressed={!backgrounds.background}
                    disabled={backgrounds.saving} w={128} h="auto"
                    onPress={() => void backgrounds.select("background")}>Standard</Button>
                  {backgrounds.current.images.filter((image) => image.kind === "background").map((image) => (
                    <Button key={image.id} aria-label={`Hintergrundbild: ${image.name}`}
                      aria-pressed={backgrounds.background?.id === image.id} disabled={backgrounds.saving}
                      w={128} h="auto" p={Spacing.one} borderWidth={2}
                      borderColor={backgrounds.background?.id === image.id ? "accent" : "backgroundSelected"}
                      onPress={() => void backgrounds.select("background", image.id)}>
                      <YStack w="100%" gap={Spacing.one}>
                        <Image source={{ uri: image.source }} resizeMode="cover" style={thumbnail} />
                        <Text color="text" numberOfLines={1}>{image.name}</Text>
                      </YStack>
                    </Button>
                  ))}
                </XStack>
              </ScrollView>
              {backgrounds.error && <Text role="alert" color="error">{backgrounds.error}</Text>}
            </YStack>
          )}

          <YStack w="100%" gap={Spacing.two} mt={Spacing.three}>
            <Text role="heading" color="text" fontSize={font(18)} fontWeight="700">
              Darstellung
            </Text>
            <Text color="text" fontSize={font(16)}>Farbmodus</Text>
            <XStack flexWrap="wrap" gap={Spacing.two}>
              {APPEARANCE_MODES.map((mode) => (
                <Button key={mode} aria-pressed={settings.mode === mode}
                  fontSize={font(16)}
                  backgroundColor={settings.mode === mode ? "accent" : "backgroundElement"}
                  color={settings.mode === mode ? "accentContrast" : "text"}
                  onPress={() => applyLocalPreferences({ mode })}>
                  {modeLabels[mode]}
                </Button>
              ))}
            </XStack>
            <Text color="text" fontSize={font(16)}>Schriftgröße</Text>
            <XStack flexWrap="wrap" gap={Spacing.two}>
              {TEXT_SCALES.map((textScale) => (
                <Button key={textScale} aria-pressed={settings.textScale === textScale}
                  fontSize={font(16)}
                  backgroundColor={settings.textScale === textScale ? "accent" : "backgroundElement"}
                  color={settings.textScale === textScale ? "accentContrast" : "text"}
                  onPress={() => applyLocalPreferences({ textScale })}>
                  {Math.round(textScale * 100)} %
                </Button>
              ))}
            </XStack>
            {appearanceFailed && (
              <Text role="alert" color="error">
                Darstellungseinstellungen konnten nicht geladen oder gespeichert werden.
              </Text>
            )}
          </YStack>

          <Button fontSize={font(16)} onPress={() => router.push("/permissions" as never)}>
            Berechtigungen
          </Button>

          {adminState.isAdmin && (
            <Button fontSize={font(16)} onPress={() => router.push("/admin")}>
              Administration
            </Button>
          )}
          {!!adminState.error && <Text role="alert" color="error">{adminState.error}</Text>}

          <Button
            onPress={() => {
              triggerPrimaryButtonHaptic();
              void handleLogout();
            }}
          >
            Logout
          </Button>

          {sessionState.status === "signed_in" && (
            <Button
              backgroundColor="error"
              color="errorText"
              onPress={() => {
                triggerPrimaryButtonHaptic();
                setLocalDataDialogVisible(true);
              }}
            >
              Lokale Daten löschen
            </Button>
          )}

          <Button
            backgroundColor="error"
            color="errorText"
            onPress={() => {
              triggerPrimaryButtonHaptic();
              setDialogVisible(true);
            }}
          >
            Account löschen
          </Button>

          {!!error && <Text color="error">{error}</Text>}
        </YStack>
      </ScrollView>

      <ConfirmDialog
        visible={dialogVisible}
        title="Account löschen"
        message="Bist du sicher? Das kann nicht rückgängig gemacht werden.
Bereits gesendete Nachrichten werden nicht vom Server gelöscht."
        onConfirm={() => void confirmDeleteAccount()}
        onCancel={() => setDialogVisible(false)}
      />
      <ConfirmDialog
        visible={localDataDialogVisible}
        title="Lokale Daten löschen"
        message="Alle lokal gespeicherten Daten dieses Accounts auf diesem Gerät werden gelöscht. Dein Account und deine Nachrichten auf dem Server bleiben bestehen."
        onConfirm={() => void confirmDeleteLocalData()}
        onCancel={() => setLocalDataDialogVisible(false)}
      />
    </YStack>
  );
}
