import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Label, Text, YStack } from "tamagui";

import { Button, Input, TextArea } from "@/components/controls";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { syncRuntime } from "@/messaging/runtime";
import { describeChatActionError } from "@/utils/chat-actions";

export default function CreateForumPostScreen() {
  const { chatId } = useLocalSearchParams<{ chatId: string }>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const offline = useSyncStatus().status === "offline";

  async function create() {
    if (title.trim().length < 2 || title.trim().length > 100) {
      setError("Der Titel muss zwischen 2 und 100 Zeichen lang sein.");
      return;
    }
    if (body.trim().length === 0 || body.trim().length > 8000) {
      setError("Der Text muss zwischen 1 und 8000 Zeichen lang sein.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await syncRuntime.createForumPost(Number(chatId), title, body);
      router.back();
    } catch (caught) {
      setError(describeChatActionError(caught, "create"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Beitrag erstellen" />
      <YStack px={Spacing.four} gap={Spacing.three}>
        <Label htmlFor="post-title">Titel</Label>
        <Input id="post-title" value={title} onChangeText={setTitle} maxLength={100} />
        <Label htmlFor="post-body">Text</Label>
        <TextArea id="post-body" value={body} onChangeText={setBody} maxLength={8000} minH={Spacing.thirteen} />
        <Text color="textSecondary">Nicht fälschungssicher, nicht erzwungen</Text>
        {offline && <Text color="error">Der Server ist nicht erreichbar. Bitte prüfe deine Verbindung.</Text>}
        {!!error && <Text color="error">{error}</Text>}
        <Button disabled={busy || offline} onPress={() => void create()}>
          {busy ? "Erstellen…" : "Beitrag erstellen"}
        </Button>
      </YStack>
    </YStack>
  );
}
