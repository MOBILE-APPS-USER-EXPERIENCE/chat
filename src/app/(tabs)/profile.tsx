import ConfirmDialog from "@/components/confirm-dialog";
import AppearanceTestChat from "@/components/appearance-test-chat";
import ProfileAvatarEditor from "@/components/profile-avatar-editor";
import { AccessTokenField } from "@/components/auth/access-token-field";
import { session, useSession } from "@/session";
import { serverRequiresAccessToken } from "@/session/serverHeaders";
import { describeAuthError } from "@/utils/auth-error";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";
import { Button, Input, TextArea } from "@/components/controls";

import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useAdminState } from "@/hooks/use-admin";
import { useAppearance } from "@/hooks/use-appearance";
import { useProfileImages } from "@/hooks/use-profile-images";
import { useProfileAvatarImages } from "@/hooks/use-profile-avatar-images";
import { useOwnProfile } from "@/hooks/use-profile-system";
import { profileService } from "@/messaging/runtime";
import { triggerPrimaryButtonHaptic } from "@/utils/primary-button-haptic";

const imageGroups = [
  { kind: "avatar", title: "Profilbild" },
  { kind: "background", title: "Hintergrundbild" },
] as const;
const thumbnail: ImageStyle = { width: "100%", height: 72 };

export default function ProfileScreen() {
  const [dialogVisible, setDialogVisible] = useState(false);
  const [error, setError] = useState<string>();
  const sessionState = useSession();
  const [imagesOpen, setImagesOpen] = useState(false);
  const images = useProfileImages(sessionState.status === "signed_in" ? sessionState.account.id : undefined);
  const selfUserid = sessionState.status === "signed_in" ? sessionState.account.userid : undefined;
  const adminState = useAdminState(selfUserid);
  const ownProfile = useOwnProfile();
  const profileUserids = useMemo(() => selfUserid ? [selfUserid] : [], [selfUserid]);
  const profileAvatarImages = useProfileAvatarImages(profileUserids);
  const ownAvatar = selfUserid ? profileAvatarImages.images[selfUserid.toLowerCase()] : undefined;
  const [avatarOverride, setAvatarOverride] = useState<{ source?: string; image?: string }>();
  const { font } = useAppearance();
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
                <YStack gap={Spacing.two} self="stretch" mt={Spacing.three}>
                  <Text fontSize={font(16)} color="text">
                    Zugangstoken
                  </Text>
                  <AccessTokenField
                    serverId={sessionState.server.id}
                    serverUrl={sessionState.server.url}
                    confirmRemoval
                  />
                </YStack>
              )}
            </>
          )}

          <Button aria-expanded={imagesOpen} fontSize={font(16)} onPress={() => setImagesOpen(!imagesOpen)}>
            Profilbild und Hintergrund auswählen
          </Button>
          {imagesOpen && images.current && (
            <YStack w="100%" gap={Spacing.three}>
              {imageGroups.map(({ kind, title }) => {
                const options = images.current?.images.filter((image) => image.kind === kind) ?? [];
                const selected = images[kind];
                return (
                  <YStack key={kind} gap={Spacing.two}>
                    <Text role="heading" color="text" fontSize={font(16)} fontWeight="700">{title}</Text>
                    {options.length === 0 && <Text color="textSecondary">Für diese Kategorie sind noch keine Bilder in der Galerie.</Text>}
                    <ScrollView horizontal showsHorizontalScrollIndicator
                      keyboardShouldPersistTaps="handled" aria-label={`${title}: Bildergalerie`}>
                      <XStack gap={Spacing.two} pb={Spacing.two} p={Spacing.one}>
                        <Button aria-label={`${title}: Standard`} aria-pressed={!selected} disabled={images.saving}
                          w={128} h="auto" borderWidth={2}
                          borderColor={!selected ? "accent" : "backgroundSelected"}
                          onPress={() => void images.select(kind)}>
                          Standard
                        </Button>
                        {options.map((image) => (
                          <Button key={image.id} aria-label={`${title}: ${image.name}`} aria-pressed={selected?.id === image.id}
                            disabled={images.saving} w={128} h="auto" p={Spacing.one}
                            borderColor={selected?.id === image.id ? "accent" : "backgroundSelected"} borderWidth={2}
                            onPress={() => void images.select(kind, image.id)}>
                            <YStack w="100%" gap={Spacing.one}>
                              <Image source={{ uri: image.source }} resizeMode="cover" style={thumbnail} />
                              <Text color="text" numberOfLines={1}>{image.name}</Text>
                            </YStack>
                          </Button>
                        ))}
                      </XStack>
                    </ScrollView>
                  </YStack>
                );
              })}
              <AppearanceTestChat avatarImage={images.avatar?.source} chatImage={images.background?.source}
                initials={getUserInitials()} />
            </YStack>
          )}
          {imagesOpen && images.error && <Text role="alert" color="error">{images.error}</Text>}

          <Button fontSize={font(16)} onPress={() => router.push("/appearance")}>
            Theming-Baukasten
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
    </YStack>
  );
}
