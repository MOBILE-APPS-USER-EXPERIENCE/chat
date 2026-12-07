import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Label, ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import { Button, Input } from "@/components/controls";
import Header from "@/components/header";
import OptionSelect from "@/components/option-select";
import { FontSize, Spacing } from "@/config/layout";
import { useChats } from "@/hooks/use-chats";
import { useCourseSelection } from "@/hooks/use-course-selection";
import { useSyncStatus } from "@/hooks/use-study-rooms";
import { getOrCreateCourseChat } from "@/messaging/course-chat";
import { syncRuntime } from "@/messaging/runtime";
import type { ChatRow } from "@/storage/types";
import { describeChatActionError } from "@/utils/chat-actions";
import {
  buildCourseChatName,
  cleanGroupName,
  findMainCourseChat,
  isCourseKind,
  labGroupInputError,
  MAX_GROUP_NAME_LENGTH,
  selectLabGroups,
  type CourseKind,
  type CourseSelection,
} from "@/utils/course-chat-name";
import {
  isStudyModule,
  isStudyProgram,
  STUDY_MODULES,
  STUDY_PROGRAMS,
  type StudyModule,
  type StudyProgram,
} from "@/utils/learning-status";

const COURSE_TITLE: Readonly<Record<CourseKind, string>> = {
  vorlesung: "Vorlesung",
  labor: "Labor für die Module",
};

function openChat(chatId: number) {
  router.push({ pathname: "/chat/[chatId]", params: { chatId: String(chatId) } });
}

const courseActions = {
  createGroup: (input: { name: string; isPublic: boolean }) => syncRuntime.createGroup(input),
  joinChat: (chatId: number) => syncRuntime.joinChat(chatId),
};

/** Shown when the server accepted the action but the local chat list could not be refreshed yet. */
const NOT_REFRESHED = "Erledigt. Der Chat erscheint nach der nächsten Synchronisierung.";

function MainChatCard({ kind, selection, chats, offline }: Readonly<{
  kind: CourseKind;
  selection: CourseSelection;
  chats: readonly ChatRow[];
  offline: boolean;
}>) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const existing = findMainCourseChat(chats, kind, selection);

  async function open() {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await getOrCreateCourseChat(chats, kind, selection, courseActions);
      if (result.refreshed) openChat(result.chatId);
      else setMessage({ text: NOT_REFRESHED, error: false });
    } catch (caughtError) {
      setMessage({
        text: describeChatActionError(caughtError, existing === null ? "create" : "join"),
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  const status = existing === null
    ? "Wird beim ersten Öffnen erstellt."
    : existing.joined ? "Du bist Mitglied." : "Beim Öffnen trittst du bei.";
  // A joined chat opens from the local copy, so it also works offline.
  const needsServer = existing === null || !existing.joined;

  return (
    <YStack backgroundColor="backgroundElement" rounded={Spacing.two} p={Spacing.three} gap={Spacing.two}>
      <Text color="accent" fontSize={FontSize.small} fontWeight="600">Hauptchat</Text>
      <Text color="text" fontWeight="600" fontSize={FontSize.large} numberOfLines={2}>
        {`${selection.module} · ${selection.studyProgram}`}
      </Text>
      <Text color="textSecondary" fontSize={FontSize.small}>{status}</Text>
      {message && <Text color={message.error ? "error" : "textSecondary"}>{message.text}</Text>}
      <Button h={Spacing.inputHeight} disabled={busy || (needsServer && offline)} onPress={() => void open()}>
        {busy ? <Spinner color="text" /> : message?.error ? "Erneut versuchen" : "Hauptchat öffnen"}
      </Button>
    </YStack>
  );
}

function LabGroupRow({ chat, group, offline }: Readonly<{ chat: ChatRow; group: string; offline: boolean }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function join() {
    setBusy(true);
    setError(undefined);
    try {
      const { refreshed } = await syncRuntime.joinChat(chat.id);
      if (refreshed) openChat(chat.id);
      else setError(NOT_REFRESHED);
    } catch (caughtError) {
      setError(describeChatActionError(caughtError, "join"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack gap={Spacing.one} py={Spacing.two}>
      <XStack items="center" justify="space-between" gap={Spacing.two}>
        <Text flex={1} color="text" fontWeight="600" numberOfLines={2}>{group}</Text>
        {chat.joined ? (
          <Button h={Spacing.inputHeight} onPress={() => openChat(chat.id)}>Öffnen</Button>
        ) : (
          <Button h={Spacing.inputHeight} disabled={busy || offline} onPress={() => void join()}>
            {busy ? <Spinner color="text" /> : "Beitreten"}
          </Button>
        )}
      </XStack>
      {!!error && <Text color="error">{error}</Text>}
    </YStack>
  );
}

function LabGroups({ selection, chats, offline }: Readonly<{
  selection: CourseSelection;
  chats: readonly ChatRow[];
  offline: boolean;
}>) {
  const groups = useMemo(() => selectLabGroups(chats, selection), [chats, selection]);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  const cleaned = cleanGroupName(name);
  const duplicate = groups.some((entry) => entry.group.toLowerCase() === cleaned.toLowerCase());
  const validation = duplicate
    ? "Diese Laborgruppe gibt es schon. Tritt ihr oben bei."
    : labGroupInputError(name, selection);

  async function create() {
    if (validation !== null || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await syncRuntime.createGroup({
        name: buildCourseChatName({ kind: "labor", ...selection, group: cleaned }),
        isPublic: true,
      });
      setName("");
      setTouched(false);
      if (result.refreshed) openChat(result.chatId);
      else setMessage({ text: NOT_REFRESHED, error: false });
    } catch (caughtError) {
      setMessage({ text: describeChatActionError(caughtError, "create"), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack gap={Spacing.two}>
      <Text color="text" fontWeight="600" fontSize={FontSize.large}>Laborgruppen</Text>
      {groups.length === 0 ? (
        <Text color="textSecondary">{`Noch keine Laborgruppe für ${selection.module}.`}</Text>
      ) : (
        groups.map((entry) => (
          <LabGroupRow key={entry.chat.id} chat={entry.chat} group={entry.group} offline={offline} />
        ))
      )}
      <Label htmlFor="lab-group-name">Neue Laborgruppe</Label>
      <Input
        id="lab-group-name"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setTouched(true);
        }}
        maxLength={MAX_GROUP_NAME_LENGTH}
        placeholder="z. B. Team 3 – Versuch 2"
        borderColor={touched && validation !== null ? "error" : "backgroundSelected"}
        color="text"
        placeholderTextColor="textSecondary"
        h={Spacing.inputHeight}
        disabled={busy}
      />
      {touched && validation !== null && (
        <Text color="error" fontSize={FontSize.small}>{validation}</Text>
      )}
      {message && <Text color={message.error ? "error" : "textSecondary"}>{message.text}</Text>}
      <Button h={Spacing.inputHeight} disabled={validation !== null || busy || offline} onPress={() => void create()}>
        {busy ? <Spinner color="text" /> : "Laborgruppe erstellen"}
      </Button>
    </YStack>
  );
}

/**
 * "Vorlesung" and "Labor für die Module" (ADR-011): choose Studiengang + Modul (remembered per
 * kind), open the one main chat of that module and, for labs, the lab groups.
 */
export default function CourseScreen() {
  const params = useLocalSearchParams<{ kind?: string; program?: string; module?: string }>();
  const kind = isCourseKind(params.kind) ? params.kind : null;
  const { selections, loading: selectionLoading, error: selectionError, save } = useCourseSelection();
  const { chats, loading: chatsLoading } = useChats();
  const { offline } = useSyncStatus();
  // Values the user picked on this screen; they win over a link from a chat and the stored choice.
  const [picked, setPicked] = useState<{ program: StudyProgram | null; module: StudyModule | null }>();
  const [saveError, setSaveError] = useState<string>();

  if (kind === null) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Kurse" />
        <Text px={Spacing.four} color="textSecondary">Diese Seite gibt es nicht.</Text>
      </YStack>
    );
  }

  const fromLink = isStudyProgram(params.program) && isStudyModule(params.module)
    ? { studyProgram: params.program, module: params.module }
    : undefined;
  const base = fromLink ?? selections[kind];
  const program = picked ? picked.program : base?.studyProgram ?? null;
  const module = picked ? picked.module : base?.module ?? null;
  const selection: CourseSelection | null =
    program !== null && module !== null ? { studyProgram: program, module } : null;

  function pick(next: { program: StudyProgram | null; module: StudyModule | null }) {
    setPicked(next);
    if (kind === null || next.program === null || next.module === null) return;
    setSaveError(undefined);
    save(kind, { studyProgram: next.program, module: next.module }).catch((caughtError: unknown) => {
      console.warn("Saving the course selection failed.", caughtError);
      setSaveError("Auswahl konnte nicht gespeichert werden.");
    });
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title={COURSE_TITLE[kind]} />
      {selectionLoading || chatsLoading ? (
        <YStack flex={1} items="center" justify="center"><Spinner size="large" color="accent" /></YStack>
      ) : (
        <ScrollView>
          <YStack px={Spacing.four} pb={Spacing.four} gap={Spacing.four}>
            <XStack gap={Spacing.two}>
              <YStack flex={1} gap={Spacing.one}>
                <Label htmlFor="course-program">Studiengang</Label>
                <OptionSelect id="course-program" value={program} options={STUDY_PROGRAMS}
                  placeholder="Studiengang" onValueChange={(value) => pick({ program: value, module })} />
              </YStack>
              <YStack flex={1} gap={Spacing.one}>
                <Label htmlFor="course-module">Modul</Label>
                <OptionSelect id="course-module" value={module} options={STUDY_MODULES}
                  placeholder="Modul" onValueChange={(value) => pick({ program, module: value })} />
              </YStack>
            </XStack>
            {(selectionError ?? saveError) && <Text color="error">{selectionError ?? saveError}</Text>}
            {offline && (
              <Text color="textSecondary" fontSize={FontSize.small}>
                Du bist offline. Erstellen und Beitreten gehen nur online.
              </Text>
            )}
            {selection === null ? (
              <Text color="textSecondary">Wähle Studiengang und Modul, um den Chat zu sehen.</Text>
            ) : (
              <>
                <MainChatCard kind={kind} selection={selection} chats={chats} offline={offline} />
                {kind === "labor" && <LabGroups selection={selection} chats={chats} offline={offline} />}
              </>
            )}
            <Text color="textSecondary" fontSize={FontSize.small}>
              Diese Chats sind öffentliche Gruppenchats. Die Zuordnung zu Studiengang und Modul
              steht nur im Chatnamen; der Server prüft sie nicht.
            </Text>
          </YStack>
        </ScrollView>
      )}
    </YStack>
  );
}
