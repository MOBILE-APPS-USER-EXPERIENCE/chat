import { Button } from "@/components/controls";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList } from "react-native";
import { isWeb, Spinner, Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import {
  ChatMembershipConfirm,
  ChatMembershipStatus,
} from "@/components/chat-membership-dialogs";
import ChatRowActions from "@/components/chat-row-actions";
import ExamPhaseCard from "@/components/exam-phase-card";
import Header from "@/components/header";
import { Plus } from "@/components/icons";
import {
  MessageSearchInput,
  MessageSearchResults,
} from "@/components/message-search";
import { config } from "@/config/config";
import { Spacing } from "@/config/layout";
import { strictInfoOf } from "@/envelope";
import { useAccessTokenState } from "@/hooks/use-access-token-state";
import { useAppearance } from "@/hooks/use-appearance";
import { useChatMarks } from "@/hooks/use-chat-marks";
import { useChatMembers } from "@/hooks/use-chat-members";
import {
  useChatMembership,
  type ChatMembership,
} from "@/hooks/use-chat-membership";
import { useChatPreviews } from "@/hooks/use-chat-previews";
import { useChats } from "@/hooks/use-chats";
import { useNotice } from "@/hooks/use-notice";
import { useNow } from "@/hooks/use-now";
import { useProfiles } from "@/hooks/use-profiles";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { useSession } from "@/session";
import type { ChatRow, RawMessage } from "@/storage/types";
import { chatAccess } from "@/utils/chat-access";
import { chatDisplayName } from "@/utils/chat-actions";
import {
  chatActivityTime,
  chatListName,
  formatChatListTime,
  previewText,
  sortChatsByActivity,
  strictPreview,
  type StrictChatPreview,
} from "@/utils/chat-list-view";
import { showInChatList } from "@/utils/chat-permissions";

function ChatListItem({
  chat,
  profiles,
  selfUserid,
  latest,
  strictChatPreview,
  nowMs,
  open,
  onOpenChange,
  membership,
}: Readonly<{
  chat: ChatRow;
  profiles: import("@/storage/types").ProfileRow[];
  selfUserid: string;
  latest: RawMessage | undefined;
  strictChatPreview: StrictChatPreview | null | undefined;
  nowMs: number;
  open: boolean;
  onOpenChange: (chatId: number | null) => void;
  membership: ChatMembership;
}>) {
  const { members } = useChatMembers(chat.id, chat.directchat);
  const { font } = useAppearance();
  const strict = strictInfoOf(chat) !== null;
  const displayName = chatListName(
    strict,
    strictChatPreview,
    chatDisplayName({
      chat,
      members,
      profiles,
      selfUserid,
    }),
  );
  const access = chatAccess(chat);
  const accessLabel =
    access === "removed"
      ? "Nicht mehr Mitglied"
      : access === "deleted"
        ? "Gelöscht"
        : null;
  const time = strict
    ? chatActivityTime(chat, latest, strictChatPreview ?? null)
    : chatActivityTime(chat, latest);
  const preview = strict
    ? strictPreview(
      strictChatPreview ?? null,
      selfUserid,
      chat.directchat,
      profiles,
    )
    : latest
      ? previewText(latest, selfUserid, chat.directchat) ||
      "Noch keine Nachrichten"
      : "Noch keine Nachrichten";
  return (
    <ChatRowActions
      chat={chat}
      name={displayName}
      open={open}
      onOpenChange={onOpenChange}
      membership={membership}
      meta={
        <Text color="textSecondary" fontSize={font(12)}>
          {formatChatListTime(time, nowMs)}
        </Text>
      }
    >
      <Button
        variant={"quiet"}
        justify="flex-start"
        onPress={() =>
          router.push({
            pathname: "/chat/[chatId]",
            params: { chatId: String(chat.id) },
          })
        }
        py={0}
        px={0}
      >
        <XStack
          flex={1}
          gap={Spacing.two}
          items="center"
          justify="flex-start"
          w="100%"
        >
          <Avatar
            label={`Avatar für ${displayName}`}
            placeholder={displayName[0]?.toUpperCase() ?? "A"}
            mr={Spacing.two}
          />
          <YStack items="flex-start" gap={Spacing.two} flex={1} w="100%">
            <Text
              fontWeight="600"
              color="text"
              fontSize={font(16)}
              numberOfLines={1}
            >
              {displayName}
            </Text>

            {accessLabel !== null && (
              <Text color="textSecondary" fontSize={font(12)} numberOfLines={1}>
                {accessLabel}
              </Text>
            )}

            <Text
              fontWeight="400"
              color="textSecondary"
              fontSize={font(14)}
              numberOfLines={1}
            >
              {preview}
            </Text>
          </YStack>
        </XStack>
      </Button>
    </ChatRowActions>
  );
}

function ChatListBody({
  loading,
  chats,
  profiles,
  selfUserid,
  latestByChat,
  strictPreviewByChat,
  nowMs,
}: Readonly<{
  loading: boolean;
  chats: ChatRow[];
  profiles: import("@/storage/types").ProfileRow[];
  selfUserid: string;
  latestByChat: Record<number, RawMessage>;
  strictPreviewByChat: Record<number, StrictChatPreview | null>;
  nowMs: number;
}>) {
  const [openRowId, setOpenRowId] = useState<number | null>(null);
  const membership = useChatMembership();
  if (loading) {
    return (
      <YStack flex={1} items="center" justify="center">
        <Spinner size="large" color="accent" />
      </YStack>
    );
  }
  if (chats.length === 0) {
    return (
      <YStack flex={1} items="center" justify="center">
        <Text color="textSecondary">Du bist noch in keinem Chat.</Text>
      </YStack>
    );
  }
  return (
    <>
      <ChatMembershipStatus membership={membership} showOffline={false} />
      <FlatList
        data={chats}
        keyExtractor={(chat) => String(chat.id)}
        renderItem={({ item }) => (
          <ChatListItem
            chat={item}
            profiles={profiles}
            selfUserid={selfUserid}
            latest={latestByChat[item.id]}
            strictChatPreview={strictPreviewByChat[item.id]}
            nowMs={nowMs}
            open={openRowId === item.id}
            onOpenChange={setOpenRowId}
            membership={membership}
          />
        )}
      />
      <ChatMembershipConfirm membership={membership} />
    </>
  );
}

function NewChatButton() {
  return (
    <Button
      circular
      size="lg"
      aria-label="Neuer Chat"
      onPress={() => router.push("/new-chat")}
      backgroundColor="accent"
      color="accentContrast"
    >
      <Plus color="accentContrast" />
    </Button>
  );
}

export default function Index() {
  // All stored chats: besides joined ones the list keeps chats the user left until deleted.
  const { chats: allChats, loading } = useChats();
  const previews = useChatPreviews();
  const { profiles } = useProfiles();
  const syncStatus = useSyncStatus();
  const [searchQuery, setSearchQuery] = useState("");
  const session = useSession();
  const notice = useNotice();
  const selfUserid =
    session.status === "signed_in" ? session.account.userid : "";
  const accessTokenState = useAccessTokenState(
    session.status === "signed_in" ? session.server.id : null,
  );
  const leftChats = useChatMarks(
    useMemo(
      () => allChats.filter((chat) => !chat.joined).map((chat) => chat.id),
      [allChats],
    ),
    "left",
  );
  const chats = useMemo(
    () => allChats.filter((chat) => chat.joined || leftChats.has(chat.id)),
    [allChats, leftChats],
  );
  const hiddenChats = useChatMarks(
    useMemo(() => chats.map((chat) => chat.id), [chats]),
    "hidden",
  );
  const sortedChats = useMemo(
    // "Chat löschen" hides a chat on this device until a newer message arrives.
    () =>
      sortChatsByActivity(
        chats,
        previews.latestByChat,
        previews.strictPreviewByChat,
      ).filter((chat) =>
        showInChatList(
          chat,
          {
            left: leftChats.get(chat.id) ?? null,
            hidden: hiddenChats.get(chat.id) ?? null,
          },
          strictInfoOf(chat) !== null
            ? chatActivityTime(
              chat,
              previews.latestByChat[chat.id],
              previews.strictPreviewByChat[chat.id] ?? null,
            )
            : chatActivityTime(chat, previews.latestByChat[chat.id]),
        ),
      ),
    [
      chats,
      previews.latestByChat,
      previews.strictPreviewByChat,
      leftChats,
      hiddenChats,
    ],
  );
  const nowMs = useNow(60_000);

  return (
    <YStack flex={1} backgroundColor="background" pb={Spacing.four}>
      <Header
        title={config.appName}
        showBackButton={false}
        action={isWeb ? <NewChatButton /> : undefined}
        avatar={{
          label: "Campus Connect Logo",
          placeholder: "CC",
          image: require("../../../assets/images/logo_bg_v0001.png"),
        }}
      />

      <YStack flex={1} gap={Spacing.two} pt={Spacing.two} px={Spacing.three}>
        {syncStatus.status === "access_denied" && (
          <Text color="error">
            {accessTokenState === "missing"
              ? "Zugangstoken fehlt. Bitte im Profil eintragen."
              : "Zugriff verweigert (Zugangstoken oder Anfragelimit). Die App versucht es später erneut."}
          </Text>
        )}
        {notice && (
          <Text color="textSecondary" px={Spacing.four} aria-live="polite">
            {notice}
          </Text>
        )}
        <MessageSearchInput value={searchQuery} onChange={setSearchQuery} />
        {searchQuery.trim() ? (
          <MessageSearchResults
            accountId={
              session.status === "signed_in" ? session.account.id : undefined
            }
            query={searchQuery}
            profiles={profiles}
            selfUserid={selfUserid}
            onSelectChat={(chat) =>
              router.push({
                pathname: "/chat/[chatId]",
                params: { chatId: String(chat.id) },
              })
            }
            onSelect={({ chat, message }) => {
              router.push({
                pathname: "/chat/[chatId]",
                params: {
                  chatId: String(chat.id),
                  messageId: String(message.id),
                },
              });
            }}
          />
        ) : (
          <>
            <ExamPhaseCard />
            <ChatListBody
              loading={loading}
              chats={sortedChats}
              profiles={profiles}
              selfUserid={selfUserid}
              latestByChat={previews.latestByChat}
              strictPreviewByChat={previews.strictPreviewByChat}
              nowMs={nowMs}
            />
          </>
        )}
      </YStack>
      {!isWeb && (
        <YStack self="flex-end" mr={Spacing.three} mb={Spacing.two}>
          <NewChatButton />
        </YStack>
      )}
    </YStack>
  );
}
