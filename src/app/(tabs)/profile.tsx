import ConfirmDialog from "@/components/confirm-dialog";
import AppearanceTestChat from "@/components/appearance-test-chat";
import { AccessTokenField } from "@/components/auth/access-token-field";
import { session, useSession } from "@/session";
import { serverRequiresAccessToken } from "@/session/serverHeaders";
import { describeAuthError } from "@/utils/auth-error";
import { router } from "expo-router";
import { useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { ScrollView, Text, XStack, YStack } from "tamagui";
import { Button } from "@/components/controls";

import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { useProfileImages } from "@/hooks/use-profile-images";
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
  const { font } = useAppearance();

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
          image: images.avatar?.source,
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
