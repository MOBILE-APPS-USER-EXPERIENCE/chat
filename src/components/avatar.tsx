import {
  Image,
  type ImageSourcePropType,
  type ImageStyle,
} from "react-native";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import { GetProps, Text, View } from "tamagui";

const avatarImageStyle: ImageStyle = { width: Spacing.seven, height: Spacing.seven };

export type AvatarProps = Readonly<
  Omit<GetProps<typeof View>, "label" | "placeholder"> & {
    label: string;
    placeholder: string;
    image?: string | ImageSourcePropType;
  }>;

export default function Avatar({ label, placeholder, image, ...viewProps }: AvatarProps,) {
  const { settings, font } = useAppearance();
  return (
    <View
      minW={Spacing.seven}
      h={Spacing.seven}
      items="center"
      justify="center"
      rounded={settings.surfaces.avatarRadius}
      overflow={image ? "hidden" : undefined}
      borderWidth={1}
      borderColor="backgroundElement"
      backgroundColor="backgroundSelected"
      {...viewProps}
      aria-label={label}
    >
      {image ? (
        <Image
          source={typeof image === "string" ? { uri: image } : image}
          style={avatarImageStyle}
          resizeMode="cover"
        />
      ) : (
        <Text fontWeight="600" color="text" fontSize={font(FontSize.larger)}>{placeholder}</Text>
      )}
    </View>
  );
}
