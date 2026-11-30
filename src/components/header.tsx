import { Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, XStack, YStack } from "tamagui";
import { Button } from "@/components/controls";
import Avatar, { AvatarProps } from "./avatar";
import { ChevronLeft } from "./icons";

export default function Header({
  title,
  subtitle,
  avatar,
  showBackButton = true,
  action,
  showSeparator = false,
}: Readonly<{
  title?: string;
  subtitle?: string;
  avatar?: AvatarProps;
  showBackButton?: boolean;
  action?: ReactNode;
  showSeparator?: boolean;
}>) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { font } = useAppearance();

  const verticalPadding = Spacing.three;
  const paddingTop = insets.top + verticalPadding;

  return (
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
        <Avatar label={avatar.label} placeholder={avatar.placeholder} image={avatar.image} mr={Spacing.two} />
      )}

      <YStack flex={1}>
        <Text fontWeight="600" color="text" fontSize={font(24)}>
          {title}
        </Text>
        {subtitle && (
          <Text color="text" fontSize={font(14)}>{subtitle}</Text>
        )}
      </YStack>
      {action}
    </XStack>
  );
}
