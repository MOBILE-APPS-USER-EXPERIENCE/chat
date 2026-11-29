import { Button, Text, XStack } from "tamagui";

import { ChevronLeft } from "@/components/icons";
import { Spacing } from "@/config/layout";

/** Minimum touch target of 44 × 44 (accessibility guideline), built from the spacing scale. */
const TOUCH_TARGET = Spacing.six + Spacing.one;

/**
 * Upvote button under a question in a study room (ADR-008): arrow up and the vote count.
 * Without `onPress` (own question) it only shows the count and cannot be pressed.
 */
export default function QuestionVoteButton({
  votes,
  active,
  onPress,
}: Readonly<{ votes: number; active: boolean; onPress?: () => void }>) {
  const color = active ? "accent" : "textSecondary";
  const label = onPress
    ? `Frage upvoten, aktuell ${votes} ${votes === 1 ? "Stimme" : "Stimmen"}`
    : `Deine Frage, aktuell ${votes} ${votes === 1 ? "Stimme" : "Stimmen"}`;

  return (
    <Button
      size="sm"
      variant="quiet"
      self="flex-start"
      minW={TOUCH_TARGET}
      minH={TOUCH_TARGET}
      px={Spacing.two}
      disabled={!onPress}
      onPress={onPress}
      aria-label={label}
      aria-pressed={onPress ? active : undefined}
    >
      <XStack items="center" gap={Spacing.one} aria-hidden>
        <XStack rotate="90deg">
          <ChevronLeft color={color} size={14} />
        </XStack>
        <Text color={color} fontWeight={active ? "700" : "400"}>{votes}</Text>
      </XStack>
    </Button>
  );
}
