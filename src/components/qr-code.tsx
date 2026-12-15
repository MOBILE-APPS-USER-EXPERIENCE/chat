import createQrCode from "qrcode-generator";
import { useMemo } from "react";
import { Path, Svg } from "react-native-svg";
import { Theme, YStack, useTheme } from "tamagui";

import { Spacing } from "@/config/layout";

function QrMatrix({ value, size }: Readonly<{ value: string; size: number }>) {
  const theme = useTheme();
  const path = useMemo(() => {
    const qr = createQrCode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const rects: string[] = [];
    for (let row = 0; row < count; row += 1) {
      for (let column = 0; column < count; column += 1) {
        if (qr.isDark(row, column)) rects.push(`M${column + 4} ${row + 4}h1v1h-1z`);
      }
    }
    return rects.join("");
  }, [value]);

  const qrSize = useMemo(() => {
    const qr = createQrCode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.getModuleCount() + 8;
  }, [value]);

  return (
    <YStack backgroundColor="background" items="center" justify="center" p={Spacing.two}>
      <Svg width={size} height={size} viewBox={`0 0 ${qrSize} ${qrSize}`}>
        <Path d={path} fill={theme.text.val} />
      </Svg>
    </YStack>
  );
}

export default function QrCode(props: Readonly<{ value: string; size?: number }>) {
  return (
    <Theme name="light">
      <QrMatrix value={props.value} size={props.size ?? 260} />
    </Theme>
  );
}
