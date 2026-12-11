import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { useAvatarImageId, useSharedImage } from "@/hooks/use-shared-images";
import { rainbowIdentityColor } from "@/utils/appearance";
import {
  Image,
  type ImageSourcePropType,
  type ImageStyle,
} from "react-native";
import { GetProps, Text, View } from "tamagui";

const avatarImageStyle: ImageStyle = { width: Spacing.seven, height: Spacing.seven };

export type AvatarProps = Readonly<
  Omit<GetProps<typeof View>, "label" | "placeholder"> & {
    label: string;
    placeholder: string;
    image?: string | ImageSourcePropType;
    userHash?: string;
    identity?: string;
  }>;

export default function Avatar({ label, placeholder, image, userHash, identity, ...viewProps }: AvatarProps) {
  const { settings, font, mode } = useAppearance();
  const imageId = useAvatarImageId(userHash);
  const profilePicture = useSharedImage(imageId);
  const source = image ?? profilePicture;
  const identityKey = userHash || identity || placeholder;
  const avatarColor = rainbowIdentityColor(identityKey, mode);
  const avatarBackground = rainbowIdentityColor(identityKey, mode === "light" ? "dark" : "light");
  return (
    <View
      w={Spacing.seven}
      h={Spacing.seven}
      items="center"
      justify="center"
      rounded={settings.surfaces.avatarRadius}
      overflow={source ? "hidden" : undefined}
      backgroundColor={avatarBackground}
      {...viewProps}
      aria-label={label}
    >
      {source ? (
        <Image
          source={typeof source === "string" ? { uri: source } : source}
          style={avatarImageStyle}
          resizeMode="cover"
        />
      ) : (
        <Text
          fontWeight="600"
          color={avatarColor}
          fontSize={font(FontSize.larger)}
        >
          {placeholder}
        </Text>
      )}
    </View>
  );
}
