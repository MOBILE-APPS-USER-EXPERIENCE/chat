import { Button, Text, XStack, YStack } from "tamagui";

import { FontSize, Spacing } from "@/config/layout";
import type { ReminderState } from "@/envelope";
import { formatCountdown, formatDue, pinnedReminder } from "@/utils/lab-reminders";

/**
 * Pinned deadline under the header of a lab chat (ADR-013), same style as the question pin.
 * Without open reminders it shows only "Termin hinzufügen", so the feature can be found.
 */
export default function ReminderPin({ reminders, nowMs, onOpen }: Readonly<{
  reminders: readonly ReminderState[];
  nowMs: number;
  /** Opens the list of all reminders of this chat. */
  onOpen: () => void;
}>) {
  const pinned = pinnedReminder(reminders, nowMs);
  const openCount = reminders.filter((reminder) => !reminder.done).length;

  if (pinned === null) {
    return (
      // Own key: Tamagui's Button calls a hook only without `size`, so the two variants must not
      // reuse one instance (React would report a changed hook order).
      <Button key="add" size="sm" variant="quiet" self="flex-start" px={0} mb={Spacing.one}
        aria-label="Termine dieses Chats öffnen" onPress={onOpen}>
        {reminders.length > 0 ? `📌 Termine (${reminders.length})` : "📌 Termin hinzufügen"}
      </Button>
    );
  }

  const overdue = pinned.due < nowMs;
  const countdown = formatCountdown(pinned.due, nowMs);
  return (
    <Button key="pinned" variant="quiet" h="auto" p={0} mb={Spacing.two} justify="flex-start"
      aria-label={`Nächster Termin: ${pinned.title}, ${formatDue(pinned.due)}, ${countdown}. Alle Termine öffnen`}
      onPress={onOpen}>
      <YStack flex={1} minW={0} px={Spacing.two} py={Spacing.one} gap={Spacing.one}
        backgroundColor="backgroundElement" borderLeftWidth={2} borderLeftColor={overdue ? "error" : "accent"}>
        <XStack items="center" justify="space-between" gap={Spacing.two}>
          <Text color="text" fontWeight="700" fontSize={FontSize.small}>
            {overdue ? "📌 Überfällig" : "📌 Nächster Termin"}
          </Text>
          {openCount > 1 && (
            <Text color="textSecondary" fontSize={FontSize.small}>{`Alle Termine (${openCount})`}</Text>
          )}
        </XStack>
        <Text color="text" fontWeight="600" numberOfLines={1}>{pinned.title}</Text>
        <Text color={overdue ? "error" : "textSecondary"} fontSize={FontSize.small} numberOfLines={1}>
          {`${formatDue(pinned.due)} · ${countdown}`}
        </Text>
      </YStack>
    </Button>
  );
}
