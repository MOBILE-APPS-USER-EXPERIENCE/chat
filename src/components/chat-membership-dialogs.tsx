import { Button, Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Spacing } from "@/config/layout";
import type { ChatMembership } from "@/hooks/use-chat-membership";

/** Confirmation for leaving or deleting a chat. Used by the chat list and the "Chat-Infos" page. */
export function ChatMembershipConfirm({ membership }: Readonly<{ membership: ChatMembership }>) {
  const { request } = membership;
  const leaving = request?.action !== "delete";
  return (
    <ConfirmDialog
      visible={request !== null}
      title={leaving ? `„${request?.name ?? ""}“ verlassen?` : `„${request?.name ?? ""}“ löschen?`}
      message={leaving
        ? "Du bekommst danach keine Nachrichten mehr aus diesem Chat."
        : "Der Chat verschwindet nur auf diesem Gerät. Die anderen Mitglieder merken nichts, und du bleibst Mitglied. Bei einer neuen Nachricht erscheint er wieder."}
      confirmLabel={leaving ? "Verlassen" : "Löschen"}
      cancelLabel="Abbrechen"
      destructive
      onConfirm={membership.confirm}
      onCancel={membership.cancel}
    />
  );
}

/** Error with "Erneut versuchen", or the offline hint. Renders nothing otherwise. */
export function ChatMembershipStatus({ membership, showOffline = true }: Readonly<{
  membership: ChatMembership;
  showOffline?: boolean;
}>) {
  if (membership.error) {
    return (
      <XStack items="center" gap={Spacing.two} px={Spacing.three}>
        <Text flex={1} color="error">{membership.error}</Text>
        <Button size="sm" disabled={membership.busy} onPress={membership.retry}>
          Erneut versuchen
        </Button>
        <Button size="sm" variant="quiet" aria-label="Meldung schließen" onPress={membership.dismissError}>
          ×
        </Button>
      </XStack>
    );
  }
  if (showOffline && membership.offline) {
    return (
      <YStack px={Spacing.three}>
        <Text color="textSecondary">Verlassen: Nur online möglich.</Text>
      </YStack>
    );
  }
  return null;
}
