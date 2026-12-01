import { resolveSizing } from "@tamagui/core";
import type { ComponentProps } from "react";
import { Button as TamaguiButton, Input as TamaguiInput, TextArea as TamaguiTextArea } from "tamagui";

import { useAppearance } from "@/hooks/use-appearance";
import { buttonGeometry } from "@/utils/appearance";

type ButtonProps = ComponentProps<typeof TamaguiButton> & { surface?: "card" };

export function Button({ surface, ...props }: ButtonProps) {
  const { settings } = useAppearance();
  const { corners, padding } = buttonGeometry(settings);
  const ordinaryButton = !props.variant && !props.circular && surface !== "card";
  const look = ordinaryButton && props.backgroundColor === undefined ? settings.buttonStyle : "standard";
  const iconSide = props.circular && corners
    ? (resolveSizing(props.size) ?? resolveSizing(undefined)).height + 2
    : undefined;
  // Cards and quiet, selected or destructive actions keep their semantic colors.
  return (
    <TamaguiButton
      {...(surface === "card" ? { rounded: settings.surfaces.cardRadius } : corners && {
        borderTopLeftRadius: corners.topLeft,
        borderTopRightRadius: corners.topRight,
        borderBottomLeftRadius: corners.bottomLeft,
        borderBottomRightRadius: corners.bottomRight,
      })}
      {...(ordinaryButton && padding !== undefined && { paddingInline: padding })}
      {...(look === "filled" && { backgroundColor: "accent", color: "accentContrast" })}
      {...(look === "outline" && { backgroundColor: "transparent", borderColor: "accent", color: "text" })}
      {...props}
      {...(iconSide !== undefined && {
        circular: false,
        w: iconSide,
        h: iconSide,
        minW: iconSide,
        maxW: iconSide,
        maxH: iconSide,
        px: 0,
      })}
    />
  );
}

export function Input(props: ComponentProps<typeof TamaguiInput>) {
  const { settings } = useAppearance();
  return <TamaguiInput rounded={settings.surfaces.fieldRadius} {...props} />;
}

export function TextArea(props: ComponentProps<typeof TamaguiTextArea>) {
  const { settings } = useAppearance();
  return <TamaguiTextArea rounded={settings.surfaces.fieldRadius} {...props} />;
}
