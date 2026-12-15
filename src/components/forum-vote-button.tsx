import { Button, Text, XStack } from "tamagui";

import { ArrowBigDown, ArrowBigUp } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";

const TOUCH_TARGET = Spacing.six + Spacing.one;

export default function ForumVoteButton({
  score, ownVote, onVote,
}: Readonly<{
  score: number;
  ownVote: 1 | -1 | null;
  onVote?: (value: 1 | -1) => void;
}>) {
  const { font } = useAppearance();
  return (
    <XStack items="center">
      <Button size="sm" variant="quiet" minW={TOUCH_TARGET} minH={TOUCH_TARGET}
        disabled={!onVote} onPress={() => onVote?.(1)} aria-label="Positiv bewerten" aria-pressed={ownVote === 1}>
        <ArrowBigUp color={ownVote === 1 ? "accent" : "textSecondary"} size={font(FontSize.large)} />
      </Button>
      <Text color="text" aria-label={`Bewertung ${score}`}>{score}</Text>
      <Button size="sm" variant="quiet" minW={TOUCH_TARGET} minH={TOUCH_TARGET}
        disabled={!onVote} onPress={() => onVote?.(-1)} aria-label="Negativ bewerten" aria-pressed={ownVote === -1}>
        <ArrowBigDown color={ownVote === -1 ? "accent" : "textSecondary"} size={font(FontSize.large)} />
      </Button>
    </XStack>
  );
}
