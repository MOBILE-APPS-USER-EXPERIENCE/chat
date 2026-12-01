import { useState } from "react";
import { Image, type ImageStyle } from "react-native";
import { Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import { Button, Input } from "@/components/controls";
import { MessagesCircle, SendHorizontal } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { contrastTextColor } from "@/utils/appearance";

const previewImageStyle: ImageStyle = { width: "100%", height: "100%" };

export default function AppearanceTestChat({
  avatarImage, chatImage, textBackgroundColor, initials = "L",
}: Readonly<{
  avatarImage?: string;
  chatImage?: string;
  textBackgroundColor?: `#${string}`;
  initials?: string;
}>) {
  const { settings, font } = useAppearance();
  const { bubbleRadius, cardRadius } = settings.surfaces;
  const [draftMessage, setDraftMessage] = useState("");
  const [testMessage, setTestMessage] = useState("Ja, ab 16 Uhr passt es.");
  const messageColor = textBackgroundColor ? contrastTextColor(textBackgroundColor) : "text";
  const bodySize = font(FontSize.standard);
  const detailSize = font(FontSize.medium);

  function sendTestMessage() {
    const message = draftMessage.trim();
    if (!message) return;
    setTestMessage(message);
    setDraftMessage("");
  }

  return (
    <YStack w="100%" gap={Spacing.two}>
      <XStack items="center" gap={Spacing.two}>
        <MessagesCircle color="text" size={18} aria-hidden />
        <Text color="text" fontSize={detailSize} fontWeight="700">Testchat</Text>
        <Text color="textSecondary" fontSize={font(FontSize.small)}>Nur Vorschau</Text>
      </XStack>
      <YStack borderWidth={1} borderColor="backgroundSelected" rounded={cardRadius} overflow="hidden">
        <XStack items="center" gap={Spacing.two} px={Spacing.two} py={Spacing.one}
          backgroundColor="backgroundSecondary">
          {avatarImage ? (
            <YStack w={Spacing.seven} h={Spacing.seven} shrink={0}
              rounded={settings.surfaces.avatarRadius} overflow="hidden">
              <Image alt="Profilbild im Testchat" source={{ uri: avatarImage }} resizeMode="cover"
                style={previewImageStyle} />
            </YStack>
          ) : <Avatar label="Profilbild im Testchat" placeholder={initials} />}
          <Text color="text" fontSize={bodySize} fontWeight="600">Lerngruppe</Text>
        </XStack>
        <YStack position="relative" overflow="hidden">
          {chatImage && (
            <YStack position="absolute" t={0} r={0} b={0} l={0} z={0} pointerEvents="none">
              <Image source={{ uri: chatImage }} resizeMode="cover" style={previewImageStyle} />
            </YStack>
          )}
          <YStack gap={Spacing.one} p={Spacing.two} position="relative" z={1}>
            <YStack self="flex-start" backgroundColor="backgroundElement" rounded={bubbleRadius} p={Spacing.two}>
              <Text color={messageColor} backgroundColor={textBackgroundColor} fontSize={bodySize}>
                Lernen wir heute zusammen?
              </Text>
            </YStack>
            <YStack self="flex-end" backgroundColor="backgroundSelected" rounded={bubbleRadius} p={Spacing.two} maxW="90%">
              <Text aria-live="polite" color={messageColor} backgroundColor={textBackgroundColor}
                fontSize={bodySize} numberOfLines={2}>{testMessage}</Text>
            </YStack>
            <XStack gap={Spacing.two} items="center">
              <Input aria-label="Testnachricht" backgroundColor="background" color="text"
                placeholder="Testnachricht …" value={draftMessage}
                onChangeText={setDraftMessage} onSubmitEditing={sendTestMessage} maxLength={120}
                flex={1} minW={0} fontSize={detailSize} placeholderTextColor="textSecondary" />
              <Button aria-label="Testnachricht senden" fontSize={detailSize} onPress={sendTestMessage}
                icon={<SendHorizontal size={16} aria-hidden />}>Senden</Button>
            </XStack>
          </YStack>
        </YStack>
      </YStack>
    </YStack>
  );
}
