import { useState } from "react";
import { Popover, Text, XStack } from "tamagui";
import { Button } from "@/components/controls";

import { ChevronLeft } from "@/components/icons";
import { SaveMessageAttachment } from "@/components/message-attachment";
import MessageReactionPicker from "@/components/message-reaction-picker";
import { Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import type { MessageOptionsButtonProps } from "./message-options-button";

export default function MessageOptionsButton({ messageId, onEditTags, onReply, reactions, onReact, shared, onEdit, onDelete, onForward,
  onToggleQuestion, isQuestion, attachments, readOnly }: MessageOptionsButtonProps) {
  const [open, setOpen] = useState(false);
  const { settings } = useAppearance();

  return (
    <Popover open={open} onOpenChange={setOpen} placement="top-end" offset={Spacing.one}
      allowFlip={{ padding: Spacing.two }} stayInFrame={{ padding: Spacing.two }}>
      <Popover.Trigger asChild>
        <Button className="message-options-trigger" size="sm" w={Spacing.four} h={Spacing.four} p={0}
          variant="quiet" aria-label={`Optionen für Nachricht ${messageId}`}>
          <XStack rotate="-90deg" aria-hidden>
            <ChevronLeft color="text" size={12} />
          </XStack>
        </Button>
      </Popover.Trigger>
      <Popover.Content aria-label="Nachrichtenoptionen" backgroundColor="background"
        borderWidth={1} borderColor="backgroundSelected" rounded={settings.surfaces.cardRadius} p={Spacing.two} gap={Spacing.one}>
        {attachments?.map((attachment) => <SaveMessageAttachment key={attachment.kind} attachment={attachment} />)}
        {!readOnly && <>
        <Text color="textSecondary" fontSize={12}>
          {shared
            ? "Sichtbar für alle Mitglieder dieses Chats, nicht abgesichert."
            : "Reaktionen bleiben auf diesem Gerät."}
        </Text>
        <MessageReactionPicker selected={reactions} onSelect={(emoji) => {
          setOpen(false);
          onReact(emoji);
        }} />
        <Button size="sm" variant="quiet" onPress={() => {
          setOpen(false);
          onReply();
        }}>Antworten</Button>
        {onForward && (
          <Button size="sm" variant="quiet" onPress={() => {
            setOpen(false);
            onForward();
          }}>Weiterleiten</Button>
        )}
        {onEdit && (
          <Button size="sm" variant="quiet" onPress={() => {
            setOpen(false);
            onEdit();
          }}>Nachricht bearbeiten</Button>
        )}
        {onDelete && (
          <Button size="sm" variant="quiet" color="error" onPress={() => {
            setOpen(false);
            onDelete();
          }}>Nachricht löschen</Button>
        )}
        {onToggleQuestion && (
          <Button size="sm" variant="quiet" onPress={() => {
            setOpen(false);
            onToggleQuestion();
          }}>{isQuestion ? "Frage zurücknehmen" : "Als Frage markieren"}</Button>
        )}
        <Button size="sm" variant="quiet" onPress={() => {
          setOpen(false);
          onEditTags();
        }}>
          Tags bearbeiten
        </Button>
        </>}
      </Popover.Content>
    </Popover>
  );
}
