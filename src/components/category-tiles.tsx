import { router } from "expo-router";
import type { ReactNode } from "react";
import { Text, XStack, YStack } from "tamagui";

import { Button } from "@/components/controls";
import { BookOpen, FlaskConical, MessagesCircle, Users } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { useCourseSelection } from "@/hooks/use-course-selection";
import { useLearningStatus } from "@/hooks/use-learning-status";
import type { CourseSelection } from "@/utils/course-chat-name";

/** Tile height: a near-square tile on phones without growing on wide screens. */
const TILE_HEIGHT = Spacing.thirteen + Spacing.five;

function Tile({ icon, title, status, highlight, label, onPress }: Readonly<{
  icon: ReactNode;
  title: string;
  status: string | null;
  /** Status in accent colour, e.g. when something still has to be chosen. */
  highlight: boolean;
  label: string;
  onPress: () => void;
}>) {
  return (
    <Button flex={1} flexBasis={0} minW={0} h={TILE_HEIGHT} p={Spacing.two} surface="card"
      backgroundColor="backgroundElement" aria-label={label} onPress={onPress}>
      <YStack flex={1} w="100%" items="center" justify="center" gap={Spacing.one}>
        {icon}
        <Text color="text" fontWeight="600" fontSize={FontSize.medium} text="center" numberOfLines={2}>
          {title}
        </Text>
        {status !== null && (
          <Text color={highlight ? "accent" : "textSecondary"} fontSize={FontSize.zero} fontWeight="600"
            text="center" numberOfLines={1}>
            {status}
          </Text>
        )}
      </YStack>
    </Button>
  );
}

function selectionLabel(selection: CourseSelection | undefined): string {
  return selection === undefined ? "Modul wählen" : `${selection.studyProgram} · ${selection.module}`;
}

/**
 * Three entry tiles above the chat list: Vorlesung, Labor (ADR-011) and the existing
 * Prüfungsvorbereitung (study rooms). The status line shows the remembered choice.
 */
export default function CategoryTiles() {
  const { selections, loading } = useCourseSelection();
  const learning = useLearningStatus();

  return (
    <XStack gap={Spacing.two}>
      <Tile
        icon={<BookOpen color="text" />}
        title="Vorlesung"
        status={loading ? null : selectionLabel(selections.vorlesung)}
        highlight={!loading && selections.vorlesung === undefined}
        label="Vorlesungschats öffnen"
        onPress={() => router.push({ pathname: "/courses/[kind]", params: { kind: "vorlesung" } })}
      />
      <Tile
        icon={<FlaskConical color="text" />}
        title="Labor für die Module"
        status={loading ? null : selectionLabel(selections.labor)}
        highlight={!loading && selections.labor === undefined}
        label="Labor für die Module öffnen"
        onPress={() => router.push({ pathname: "/courses/[kind]", params: { kind: "labor" } })}
      />
      <Tile
        icon={<Users color="text" />}
        title="Prüfungs­vorbereitung"
        status={learning.loading ? null : learning.status === null ? "Lernstatus fehlt" : learning.status.module}
        highlight={!learning.loading && learning.status === null}
        label="Lernräume (Prüfungsphase) öffnen"
        onPress={() => router.push("/exam-phase")}
      />
      <Tile
        icon={<MessagesCircle color="text" />}
        title="Foren"
        status={null}
        highlight={false}
        label="Foren öffnen"
        onPress={() => router.push("/forum")}
      />
    </XStack>
  );
}
