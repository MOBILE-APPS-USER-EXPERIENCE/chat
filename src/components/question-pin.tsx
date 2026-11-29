import { useState } from "react";
import { Button, Text, XStack, YStack } from "tamagui";

import { Spacing } from "@/config/layout";
import type { StudyRoomQuestion } from "@/utils/study-room-questions";

function author(question: StudyRoomQuestion): string {
  const { message } = question;
  return message.userNick ?? message.userFullname ?? message.userid;
}

function votesText(votes: number): string {
  return `${votes} ${votes === 1 ? "Stimme" : "Stimmen"}`;
}

function QuestionLine({ question, onOpen }: Readonly<{
  question: StudyRoomQuestion;
  onOpen: (id: number) => void;
}>) {
  return (
    <Button size="sm" variant="quiet" justify="flex-start" px={0} h="auto" py={Spacing.one}
      aria-label={`Zur Frage von ${author(question)} springen, ${votesText(question.votes)}`}
      onPress={() => onOpen(question.message.id)}>
      <XStack flex={1} minW={0} items="center" gap={Spacing.two}>
        <YStack flex={1} minW={0}>
          <Text color="textSecondary" fontSize={12}>{author(question)}</Text>
          <Text color="text" numberOfLines={2}>{question.message.text ?? ""}</Text>
        </YStack>
        <Text color="textSecondary">{`↑ ${question.votes}`}</Text>
      </XStack>
    </Button>
  );
}

/**
 * Pinned top question under the header of a study room (ADR-008), same style as the reply
 * preview. "Alle Fragen (n)" lists all questions sorted by votes. Renders nothing without questions.
 */
export default function QuestionPin({ questions, onOpen }: Readonly<{
  questions: readonly StudyRoomQuestion[];
  onOpen: (id: number) => void;
}>) {
  const [expanded, setExpanded] = useState(false);
  if (questions.length === 0) return null;
  const [top, ...rest] = questions;

  return (
    <YStack mx={Spacing.three} mb={Spacing.two} px={Spacing.two} py={Spacing.one}
      backgroundColor="backgroundElement" borderLeftWidth={2} borderLeftColor="accent">
      <Text color="text" fontWeight="700">Top-Frage</Text>
      <QuestionLine question={top} onOpen={onOpen} />
      {rest.length > 0 && (
        <>
          <Button size="sm" variant="quiet" self="flex-start" px={0} aria-expanded={expanded}
            onPress={() => setExpanded((value) => !value)}>
            {expanded ? "Weniger anzeigen" : `Alle Fragen (${questions.length})`}
          </Button>
          {expanded && rest.map((question) => (
            <QuestionLine key={question.message.id} question={question} onOpen={onOpen} />
          ))}
        </>
      )}
    </YStack>
  );
}
