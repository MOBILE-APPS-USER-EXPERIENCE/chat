import {
  Image,
  type ImageSourcePropType,
  type ImageStyle,
} from "react-native";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { useAvatarImageId, useSharedImage } from "@/hooks/use-shared-images";
import { GetProps, Text, View } from "tamagui";

const avatarImageStyle: ImageStyle = { width: Spacing.seven, height: Spacing.seven };

export type AvatarProps = Readonly<
  Omit<GetProps<typeof View>, "label" | "placeholder"> & {
    label: string;
    placeholder: string;
    image?: string | ImageSourcePropType;
    userHash?: string;
  }>;

export default function Avatar({ label, placeholder, image, userHash, ...viewProps }: AvatarProps) {
  const { settings, font } = useAppearance();
  const imageId = useAvatarImageId(userHash);
  const profilePicture = useSharedImage(imageId);
  const source = image ?? profilePicture;
  return (
    <View
      minW={Spacing.seven}
      h={Spacing.seven}
      items="center"
      justify="center"
      rounded={settings.surfaces.avatarRadius}
      overflow={source ? "hidden" : undefined}
      borderWidth={1}
      borderColor="backgroundElement"
      backgroundColor="backgroundSelected"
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
        <Text fontWeight="600" color="text" fontSize={font(FontSize.larger)}>{placeholder}</Text>
      )}
    </View>
  );
}
