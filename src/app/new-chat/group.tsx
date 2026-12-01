import { router } from "expo-router";
import { useState } from "react";
import { Label, Switch, Text, XStack, YStack } from "tamagui";
import { Button, Input } from "@/components/controls";

import Header from "@/components/header";
import { STRICT_CHATS_ENABLED } from "@/config/features";
import { FontSize, Spacing } from "@/config/layout";
import { syncRuntime } from "@/messaging/runtime";
import { describeChatActionError } from "@/utils/chat-actions";

const NAME_FORBIDDEN = "Der Name darf die Zeichen < und > nicht enthalten.";

export default function NewGroupScreen() {
  const [name, setName] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [moderation, setModeration] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function handleCreate() {
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 100) {
      setError("Der Name muss zwischen 2 und 100 Zeichen lang sein.");
      return;
    }
    if (/[<>]/.test(trimmed)) {
      setError(NAME_FORBIDDEN);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await syncRuntime.createGroup({
        name: trimmed,
        isPublic,
        moderation,
      });
      if (result.refreshed) {
        router.dismissAll();
        router.push({
          pathname: "/chat/[chatId]",
          params: { chatId: String(result.chatId) },
        });
      } else router.replace("/");
    } catch (error_) {
      setError(describeChatActionError(error_));
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Gruppe erstellen" />
      <YStack px={Spacing.four} gap={Spacing.four}>
        <YStack gap={Spacing.two}>
          <Label htmlFor="group-name">Name der Gruppe</Label>
          <Input
            id="group-name"
            value={name}
            onChangeText={setName}
            placeholder="Name der Gruppe"
            borderColor="backgroundSelected"
            color="text"
            placeholderTextColor="textSecondary"
            h={Spacing.inputHeight}
          />
        </YStack>
        <YStack gap={Spacing.one}>
          <XStack items="center" justify="space-between">
            <Label htmlFor="public-group">Öffentlich</Label>
            <Switch
              id="public-group"
              checked={isPublic}
              onCheckedChange={setIsPublic}
              backgroundColor={isPublic ? "accent" : "backgroundSelected"}
              aria-label="Öffentlich"
            >
              <Switch.Thumb backgroundColor="background" />
            </Switch>
          </XStack>
          <Text color="textSecondary" fontSize={FontSize.small}>
            Öffentliche Gruppen kann jede Person betreten. Private Gruppen nur mit Einladung.
          </Text>
        </YStack>
        {STRICT_CHATS_ENABLED && (
          <YStack gap={Spacing.one}>
            <XStack items="center" justify="space-between">
              <Label htmlFor="group-moderation">
                Besitzer darf Nachrichten anderer löschen
              </Label>
              <Switch
                id="group-moderation"
                checked={moderation}
                onCheckedChange={setModeration}
                backgroundColor={moderation ? "accent" : "backgroundSelected"}
                aria-label="Besitzer darf Nachrichten anderer löschen"
              >
                <Switch.Thumb backgroundColor="background" />
              </Switch>
            </XStack>
            <Text color="textSecondary" fontSize={FontSize.small}>
              Nur eine Konvention dieser App. Der Server verhindert nichts.
            </Text>
          </YStack>
        )}
        {error && <Text color="error">{error}</Text>}
        <Button disabled={busy} onPress={() => void handleCreate()}
          h={Spacing.inputHeight}>
          {busy ? "Erstellen…" : "Erstellen"}
        </Button>
      </YStack>
    </YStack>
  );
}
