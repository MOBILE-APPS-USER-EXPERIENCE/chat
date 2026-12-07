import { Button, Text, XStack } from "tamagui";

import { ArrowBigUp } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";

/** Minimum touch target of 44 × 44 (accessibility guideline), built from the spacing scale. */
const TOUCH_TARGET = Spacing.six + Spacing.one;

/**
 * Upvote button under a question in a study room (ADR-009): arrow up and the vote count.
 * Without `onPress` (own question) it only shows the count and cannot be pressed.
 */
export default function QuestionVoteButton({
  votes,
  active,
  onPress,
}: Readonly<{ votes: number; active: boolean; onPress?: () => void }>) {
  const { font } = useAppearance()
  const color = active ? "accent" : "textSecondary";
  const voteLabel = votes === 1 ? "Stimme" : "Stimmen";
  const label = onPress
    ? `Frage upvoten, aktuell ${votes} ${voteLabel}`
    : `Deine Frage, aktuell ${votes} ${voteLabel}`;

  return (
    <Button
      size="sm"
      variant="quiet"
      self="flex-start"
      minW={TOUCH_TARGET}
      minH={TOUCH_TARGET}
      pl={0}
      disabled={!onPress}
      onPress={onPress}
      aria-label={label}
      aria-pressed={onPress ? active : undefined}
    >
      <XStack items="center" gap={Spacing.one} aria-hidden>
        <ArrowBigUp color={color} size={font(FontSize.large)} />
        <Text color={color} fontWeight={active ? "700" : "400"}>{votes}</Text>
      </XStack>
    </Button>
  );
}
