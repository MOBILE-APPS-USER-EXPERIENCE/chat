import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import { Button } from "@/components/controls";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useChats } from "@/hooks/use-chats";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { syncRuntime } from "@/messaging/runtime";
import type { ChatRow } from "@/storage/types";
import { describeChatActionError } from "@/utils/chat-actions";
import { chatTitle } from "@/utils/chat-header";
import { selectForums } from "@/utils/forum";

function openForum(chatId: number) {
  router.push({ pathname: "/forum-detail", params: { chatId: String(chatId) } });
}

function BrowseRow({ chat }: Readonly<{ chat: ChatRow }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [joined, setJoined] = useState(false);

  async function join() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await syncRuntime.joinChat(chat.id);
      if (result.refreshed) openForum(chat.id);
      else setJoined(true);
    } catch (caught) {
      setError(describeChatActionError(caught, "join"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack gap={Spacing.one}>
      <XStack items="center" justify="space-between" gap={Spacing.two}>
        <Text flex={1} color="text">{chatTitle(chat)}</Text>
        <Button disabled={busy || joined} onPress={() => void join()}>{busy ? "Beitreten…" : "Beitreten"}</Button>
      </XStack>
      {!!error && <Text color="error">{error}</Text>}
      {joined && <Text color="textSecondary">Beigetreten. Die Liste wird beim nächsten Sync aktualisiert.</Text>}
    </YStack>
  );
}

export default function ForumScreen() {
  const { chats, loading, error } = useChats({ includeForums: true });
  const { status } = useSyncStatus();
  const forums = selectForums(chats);
  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Foren" showBackButton={false} />
      {status === "storage_error" ? (
        <YStack px={Spacing.four}><Text color="error">Lokale Foren konnten nicht geladen werden.</Text></YStack>
      ) : loading ? (
        <YStack flex={1} items="center" justify="center"><Spinner size="large" color="accent" /></YStack>
      ) : (
        <ScrollView flex={1}>
          <YStack px={Spacing.four} gap={Spacing.four}>
            {!!error && <Text color="error">{error}</Text>}
            {status === "offline" && (
              <Text color="textSecondary">Du bist offline. Angezeigt wird der letzte gespeicherte Stand.</Text>
            )}
            {status === "access_denied" && (
              <Text color="error">Zugriff verweigert. Bitte prüfe Zugangstoken und Verbindung.</Text>
            )}
            <Button onPress={() => router.push("/forum-create")}>Forum erstellen</Button>
            <Text color="text" fontWeight="600">Meine Foren</Text>
            {forums.joined.length === 0 && <Text color="textSecondary">Du bist noch keinem Forum beigetreten.</Text>}
            {forums.joined.map((chat) => (
              <Button key={chat.id} justify="flex-start" onPress={() => openForum(chat.id)}>
                {chatTitle(chat)}
              </Button>
            ))}
            <Text color="text" fontWeight="600">Öffentliche Foren</Text>
            {forums.browse.length === 0 && <Text color="textSecondary">Keine öffentlichen Foren gefunden.</Text>}
            {forums.browse.map((chat) => <BrowseRow key={chat.id} chat={chat} />)}
          </YStack>
        </ScrollView>
      )}
    </YStack>
  );
}
