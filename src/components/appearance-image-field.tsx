import { Text } from "tamagui";

export type AppearanceImageFieldProps = Readonly<{
  label: string;
  disabled?: boolean;
  maxDimension: number;
  onAdd: (image: string, name: string) => Promise<void>;
}>;

export default function AppearanceImageField({ label }: AppearanceImageFieldProps) {
  return <Text color="textSecondary">{label} ist in der Web-App verfügbar.</Text>;
}
