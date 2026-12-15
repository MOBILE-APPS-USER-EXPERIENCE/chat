import { router } from "expo-router";
import { useState } from "react";
import { Checkbox, Label, Text, XStack, YStack } from "tamagui";

import { Button, Input } from "@/components/controls";
import Header from "@/components/header";
import { Check } from "@/components/icons";
import { FontSize, Spacing } from "@/config/layout";
import { syncRuntime } from "@/messaging/runtime";
import { describeChatActionError } from "@/utils/chat-actions";

export default function CreateForumScreen() {
  const [name, setName] = useState("");
  const [moderation, setModeration] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function create() {
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 100) {
      setError("Der Name muss zwischen 2 und 100 Zeichen lang sein.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await syncRuntime.createForum(trimmed, moderation);
      if (result.refreshed) {
        router.replace({ pathname: "/forum-detail", params: { chatId: String(result.chatId) } });
      } else {
        router.back();
      }
    } catch (caught) {
      setError(describeChatActionError(caught, "create"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Forum erstellen" />
      <YStack px={Spacing.four} gap={Spacing.four}>
        <YStack gap={Spacing.two}>
          <Label htmlFor="forum-name">Name des Forums</Label>
          <Input id="forum-name" value={name} onChangeText={setName}
            placeholder="Name des Forums" h={Spacing.inputHeight} />
        </YStack>
        <YStack gap={Spacing.one}>
          <XStack items="center" gap={Spacing.two}>
            <Checkbox id="forum-moderation" checked={moderation}
              onCheckedChange={(checked) => setModeration(checked === true)}
              aria-label="Besitzer darf Beiträge ausblenden">
              <Checkbox.Indicator><Check color="accent" /></Checkbox.Indicator>
            </Checkbox>
            <Label htmlFor="forum-moderation" flex={1}>Besitzer darf Beiträge ausblenden</Label>
          </XStack>
          <Text color="textSecondary" fontSize={FontSize.small}>
            Das Ausblenden ist nur eine Konvention dieser App und wird nicht erzwungen.
          </Text>
        </YStack>
        {!!error && <Text color="error">{error}</Text>}
        <Button disabled={busy} onPress={() => void create()} h={Spacing.inputHeight}>
          {busy ? "Erstellen…" : "Erstellen"}
        </Button>
      </YStack>
    </YStack>
  );
}
