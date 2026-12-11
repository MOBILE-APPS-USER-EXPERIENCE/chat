import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList } from "react-native";
import { Button, Input, Spinner, Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import ConfirmDialog from "@/components/confirm-dialog";
import Header from "@/components/header";
import { Check } from "@/components/icons";
import { Spacing } from "@/config/layout";
import { useChatMembers } from "@/hooks/use-chat-members";
import { useChats } from "@/hooks/use-chats";
import { showNotice } from "@/hooks/use-notice";
import { useProfiles } from "@/hooks/use-profiles";
import {
  clearForwardSource,
  forwardToChats,
  getForwardSource,
  needsPrivacyConfirm,
  type ForwardTarget,
} from "@/messaging/forward-message";
import { chatWriter } from "@/messaging/runtime";
import { useSession } from "@/session";
import type { ChatRow, ProfileRow } from "@/storage/types";
import { chatAccess } from "@/utils/chat-access";
import { chatDisplayName, directChatPeerHash } from "@/utils/chat-actions";
import { forwardDisplayText, parseForwardText } from "@/utils/forward-text";

/** Minimum touch target of 44 × 44 (accessibility guideline), built from the spacing scale. */
const TOUCH_TARGET = Spacing.six + Spacing.one;

function ChatChoice({ chat, profiles, selfUserid, selected, onToggle, onName }: Readonly<{
  chat: ChatRow;
  profiles: readonly ProfileRow[];
  selfUserid: string;
  selected: boolean;
  onToggle: (target: ForwardTarget) => void;
  /** Reports the display name, so the screen can filter and name failed targets. */
  onName: (chatId: number, name: string) => void;
}>) {
  const { members } = useChatMembers(chat.id, chat.directchat);
  const name = chatDisplayName({ chat, members, profiles, selfUserid });
  useEffect(() => onName(chat.id, name), [chat.id, name, onName]);
  return (
    <Button variant="quiet" justify="flex-start" minH={TOUCH_TARGET} role="checkbox"
      aria-checked={selected} aria-label={`${name}, ${selected ? "ausgewählt" : "nicht ausgewählt"}`}
      onPress={() => onToggle({ id: chat.id, name })}
      // Same row style as the chat list; only a selected row gets a background.
      {...(selected ? { backgroundColor: "backgroundSelected" as const } : {})}>
      <XStack flex={1} w="100%" items="center" justify="flex-start" gap={Spacing.two}>
        <Avatar label={`Avatar für ${name}`} placeholder={name[0]?.toUpperCase() ?? "A"}
          userHash={directChatPeerHash(chat, members, profiles, selfUserid)} mr={Spacing.two} />
        <Text flex={1} fontWeight="600" color="text" fontSize={16} numberOfLines={1}>{name}</Text>
        {selected && <Check color="accent" size={20} aria-hidden />}
      </XStack>
    </Button>
  );
}

/**
 * "Weiterleiten an …" (ADR-010): preview, search and a multi-select list of the chats the user is
 * in, without the source chat. Each selected chat gets a new message through the outbox.
 */
export default function ForwardScreen() {
  // Read once: the stored source is cleared when the screen closes.
  const [source] = useState(getForwardSource);
  const { chats, loading } = useChats({ joined: true });
  const { profiles } = useProfiles();
  const session = useSession();
  const selfUserid = session.status === "signed_in" ? session.account.userid : "";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ForwardTarget[]>([]);
  const [names, setNames] = useState<Readonly<Record<number, string>>>({});
  const [failed, setFailed] = useState<ForwardTarget[]>([]);
  const [sending, setSending] = useState(false);
  const [confirmPrivacy, setConfirmPrivacy] = useState(false);

  useEffect(() => clearForwardSource, []);

  const candidates = useMemo(
    () => chats.filter((chat) => chat.id !== source?.sourceChatId && chatAccess(chat) === "active"),
    [chats, source],
  );
  const needle = query.trim().toLowerCase();
  const visible = needle.length === 0
    ? candidates
    : candidates.filter((chat) => (names[chat.id] ?? "").toLowerCase().includes(needle));
  const onName = useMemo(() => (chatId: number, name: string) => {
    setNames((current) => (current[chatId] === name ? current : { ...current, [chatId]: name }));
  }, []);

  if (source === null) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Weiterleiten an …" />
        <YStack px={Spacing.four}>
          <Text color="textSecondary">Keine Nachricht zum Weiterleiten ausgewählt.</Text>
        </YStack>
      </YStack>
    );
  }

  const previewAuthor = parseForwardText(source.text)?.author ?? source.author;
  const toggle = (target: ForwardTarget) => {
    setSelected((current) => current.some((entry) => entry.id === target.id)
      ? current.filter((entry) => entry.id !== target.id)
      : [...current, target]);
  };

  async function send(targets: readonly ForwardTarget[]) {
    if (source === null || targets.length === 0 || sending) return;
    setSending(true);
    const result = await forwardToChats(source, targets, (chatId, text) => chatWriter.sendMessage(chatId, text));
    setSending(false);
    const sent = targets.length - result.failed.length;
    setFailed(result.failed);
    if (result.failed.length === 0) {
      showNotice(sent === 1 ? "Weitergeleitet an 1 Chat" : `Weitergeleitet an ${sent} Chats`);
      router.back();
    }
  }

  function requestSend() {
    const targetChats = candidates.filter((chat) => selected.some((entry) => entry.id === chat.id));
    if (source !== null && needsPrivacyConfirm(source, targetChats)) {
      setConfirmPrivacy(true);
      return;
    }
    void send(selected);
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Weiterleiten an …" />
      <YStack px={Spacing.three} gap={Spacing.two} flex={1}>
        <YStack backgroundColor="backgroundElement" borderLeftWidth={2} borderLeftColor="accent"
          px={Spacing.two} py={Spacing.one}>
          <Text color="text" fontWeight="700">{previewAuthor}</Text>
          <Text color="textSecondary" numberOfLines={2}>{forwardDisplayText(source.text)}</Text>
        </YStack>
        <Input value={query} onChangeText={setQuery} placeholder="Chat suchen" aria-label="Chat suchen" />
        {failed.map((target) => (
          <XStack key={target.id} items="center" gap={Spacing.two}>
            <Text flex={1} color="error">{`An ${target.name} nicht gesendet`}</Text>
            <Button size="sm" minH={TOUCH_TARGET} disabled={sending} onPress={() => void send(failed)}>
              Erneut versuchen
            </Button>
          </XStack>
        ))}
        {loading ? (
          <YStack flex={1} items="center" justify="center"><Spinner size="large" color="accent" /></YStack>
        ) : candidates.length === 0 ? (
          <Text color="textSecondary">Du hast keine anderen Chats zum Weiterleiten.</Text>
        ) : (
          <FlatList
            data={visible}
            keyExtractor={(chat) => String(chat.id)}
            renderItem={({ item }) => (
              <ChatChoice chat={item} profiles={profiles} selfUserid={selfUserid}
                selected={selected.some((entry) => entry.id === item.id)} onToggle={toggle} onName={onName} />
            )}
          />
        )}
        <Button minH={TOUCH_TARGET} mb={Spacing.four} backgroundColor="accent" color="accentContrast"
          disabled={selected.length === 0 || sending} opacity={selected.length === 0 ? 0.5 : 1}
          aria-label={`Senden an ${selected.length} Chats`} onPress={requestSend}
          icon={sending ? <Spinner color="accentContrast" /> : undefined}>
          {`Senden (${selected.length})`}
        </Button>
      </YStack>
      <ConfirmDialog
        visible={confirmPrivacy}
        title="Privater Chat"
        message="Diese Nachricht stammt aus einem privaten Chat. Trotzdem weiterleiten?"
        confirmLabel="Weiterleiten"
        cancelLabel="Abbrechen"
        destructive={false}
        onConfirm={() => {
          setConfirmPrivacy(false);
          void send(selected);
        }}
        onCancel={() => setConfirmPrivacy(false)}
      />
    </YStack>
  );
}
