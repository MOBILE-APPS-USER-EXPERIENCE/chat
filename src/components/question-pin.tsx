import { useState } from "react";
import { Button, Text, XStack, YStack } from "tamagui";

import { Spacing } from "@/config/layout";
import type { ProfileRow } from "@/storage/types";
import type { QuestionSummary } from "@/utils/study-room-questions";
import { profileName } from "@/utils/strict-timeline";

function votesText(votes: number): string {
  return `${votes} ${votes === 1 ? "Stimme" : "Stimmen"}`;
}

function QuestionLine({ question, profiles, onOpen }: Readonly<{
  question: QuestionSummary;
  profiles: readonly ProfileRow[];
  onOpen: (serverId: number) => void;
}>) {
  const author = profileName(question.item.author, profiles);
  return (
    <Button size="sm" variant="quiet" justify="flex-start" px={0} h="auto" py={Spacing.one}
      aria-label={`Zur Frage von ${author} springen, ${votesText(question.votes)}`}
      onPress={() => onOpen(question.item.serverId)}>
      <XStack flex={1} minW={0} items="center" gap={Spacing.two}>
        <YStack flex={1} minW={0}>
          <Text color="textSecondary" fontSize={12}>{author}</Text>
          <Text color="text" numberOfLines={2}>{question.item.text ?? ""}</Text>
        </YStack>
        <Text color="textSecondary">{`↑ ${question.votes}`}</Text>
      </XStack>
    </Button>
  );
}

/**
 * Pinned top question under the header of a study room (ADR-009), same style as the reply
 * preview. "Alle Fragen (n)" lists all questions sorted by votes. Renders nothing without questions.
 */
export default function QuestionPin({ questions, profiles, onOpen }: Readonly<{
  questions: readonly QuestionSummary[];
  profiles: readonly ProfileRow[];
  onOpen: (serverId: number) => void;
}>) {
  const [expanded, setExpanded] = useState(false);
  if (questions.length === 0) return null;
  const [top, ...rest] = questions;

  return (
    <YStack mx={Spacing.three} mb={Spacing.two} px={Spacing.two} py={Spacing.one}
      backgroundColor="backgroundElement" borderLeftWidth={2} borderLeftColor="accent">
      <Text color="text" fontWeight="700">Top-Frage</Text>
      <QuestionLine question={top} profiles={profiles} onOpen={onOpen} />
      {rest.length > 0 && (
        <>
          <Button size="sm" variant="quiet" self="flex-start" px={0} aria-expanded={expanded}
            onPress={() => setExpanded((value) => !value)}>
            {expanded ? "Weniger anzeigen" : `Alle Fragen (${questions.length})`}
          </Button>
          {expanded && rest.map((question) => (
            <QuestionLine key={question.target} question={question} profiles={profiles} onOpen={onOpen} />
          ))}
        </>
      )}
    </YStack>
  );
}
