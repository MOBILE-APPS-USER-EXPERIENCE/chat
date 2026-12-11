import { Button } from "@/components/controls";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { useNetworkState } from "expo-network";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, XStack, YStack } from "tamagui";
import Avatar, { AvatarProps } from "./avatar";
import { ChevronLeft } from "./icons";

export default function Header({
  title,
  subtitle,
  avatar,
  showBackButton = true,
  action,
  showSeparator = false,
  onTitlePress,
  titleLabel,
  titleFontSize = FontSize.large,
}: Readonly<{
  title?: string;
  subtitle?: string;
  avatar?: AvatarProps;
  showBackButton?: boolean;
  action?: ReactNode;
  showSeparator?: boolean;
  /** Makes the title pressable (e.g. "Chat-Infos öffnen"). Without it the title is plain text. */
  onTitlePress?: () => void;
  titleLabel?: string;
  titleFontSize?: (typeof FontSize)[keyof typeof FontSize];
}>) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { font } = useAppearance();
  const networkState = useNetworkState();
  const offline = networkState.isConnected === false;

  const verticalPadding = Spacing.three;
  const paddingTop = insets.top + verticalPadding;
  const titleBlock = (
    <YStack flex={1}>
      <Text fontWeight="600" color="text" fontSize={font(titleFontSize)} numberOfLines={1} textAlignLast="left">
        {title}
      </Text>
      {subtitle && (
        <Text color="text" fontSize={font(14)} numberOfLines={1}>{subtitle}</Text>
      )}
    </YStack>
  );

  return (<>
    <XStack
      w="100%"
      h={paddingTop + Spacing.seven + verticalPadding}
      gap={Spacing.two}
      items="center"
      justify="flex-start"
      pt={paddingTop}
      pb={verticalPadding}
      px={Spacing.three}
      borderBottomWidth={showSeparator ? 1 : 0}
      borderBottomColor={showSeparator ? "accent" : "transparent"}
    >
      {showBackButton && (
        <Button
          ml={-Spacing.three}
          mr={-Spacing.two}
          variant="quiet"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
              return;
            }
            router.push("/");
          }}
        >
          <ChevronLeft color="text" aria-label="Back" />
        </Button>
      )}

      {avatar && (
        <Avatar label={avatar.label} placeholder={avatar.placeholder} image={avatar.image}
          userHash={avatar.userHash} mr={Spacing.two} />
      )}

      {onTitlePress ? (
        <Button flex={1} variant="quiet" justify="flex-start" px={0} aria-label={titleLabel}
          onPress={onTitlePress}>
          {titleBlock}
        </Button>
      ) : titleBlock}
      {action}
    </XStack>
    {offline && (
      <YStack
        items="center"
        px={Spacing.three}
        py={Spacing.two}
        backgroundColor="errorBackground"
        textAlignLast={"center"}
      >
        <Text color="error">
          Du bist gerade offline.
        </Text>
        <Text color="error">
          Einige Funktionen sind möglicherweise nicht verfügbar.
        </Text>
      </YStack>
    )}
  </>
  );
}
