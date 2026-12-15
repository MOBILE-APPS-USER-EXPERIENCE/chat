import { useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Spinner, Text, YStack } from "tamagui";

import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useChats } from "@/hooks/use-chats";
import { syncRuntime } from "@/messaging/runtime";
import { chatTitle } from "@/utils/chat-header";
import { selectForums } from "@/utils/forum";

export default function ForumDetailScreen() {
  const { chatId: param } = useLocalSearchParams<{ chatId: string }>();
  const chatId = Number(param);
  const { chats, loading, error } = useChats({ includeForums: true });
  const forum = selectForums(chats).joined.find((chat) => chat.id === chatId);
  const openForumId = forum?.id ?? null;

  useEffect(() => {
    if (openForumId === null) return;
    syncRuntime.setOpenChatId(openForumId);
    return () => syncRuntime.setOpenChatId(null);
  }, [openForumId]);

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title={forum ? chatTitle(forum) : "Forum"} />
      <YStack flex={1} px={Spacing.four} items="center" justify="center">
        {loading ? <Spinner size="large" color="accent" /> :
          error ? <Text color="error">{error}</Text> :
            <Text color="textSecondary">{forum ? "Noch keine Beiträge" : "Forum nicht verfügbar."}</Text>}
      </YStack>
    </YStack>
  );
}
