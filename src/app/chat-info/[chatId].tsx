import { router, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { Button, H2, ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import Avatar from "@/components/avatar";
import AppearanceImageField from "@/components/appearance-image-field";
import { ChatMembershipConfirm, ChatMembershipStatus } from "@/components/chat-membership-dialogs";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import { useChat } from "@/hooks/use-chat";
import { useChatMembers } from "@/hooks/use-chat-members";
import { useChatMembership } from "@/hooks/use-chat-membership";
import { useProfileAvatarImages } from "@/hooks/use-profile-avatar-images";
import { useProfiles } from "@/hooks/use-profiles";
import { useGroupChatImage } from "@/hooks/use-group-chat-image";
import { AccessDeniedError } from "@/messaging/errors";
import { canSetGroupImage } from "@/messaging/groupChatImage";
import { publishGroupChatImage } from "@/messaging/runtime";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { canQrInviteChat } from "@/utils/chat-header";
import { useSession } from "@/session";
import { chatDisplayName, directChatPeerHash, profileHash } from "@/utils/chat-actions";
import { ACCESS_DENIED_MESSAGE, describeAuthError } from "@/utils/auth-error";
import {
  canDeleteChat,
  canLeaveChat,
  deleteChatNeedsNetwork,
  chatKindLabel,
  groupChatMembers,
  initialsOf,
  memberCountLabel,
  type ChatMemberView,
} from "@/utils/chat-permissions";

/** Minimum touch target of 44 × 44 (accessibility guideline), built from the spacing scale. */
const TOUCH_TARGET = Spacing.six + Spacing.one;

function MemberLine({ member, invited, userHash, avatarImage }: Readonly<{
  member: ChatMemberView;
  invited: boolean;
  userHash?: string;
  avatarImage?: string;
}>) {
  const hint = [member.isSelf && "(Du)", member.isOwner && "Ersteller"].filter(Boolean).join(" · ");
  return (
    <XStack items="center" gap={Spacing.three} py={Spacing.one} opacity={invited ? 0.5 : 1}>
      <Avatar label={`Avatar für ${member.name}`} placeholder={member.initials}
        image={avatarImage} userHash={userHash} />
      <YStack flex={1} minW={0}>
        <Text color="text" fontWeight="600" numberOfLines={1}>{member.name}</Text>
        {hint.length > 0 && <Text color="textSecondary" fontSize={12}>{hint}</Text>}
        {invited && <Text color="textSecondary" fontSize={12}>Noch nicht beigetreten</Text>}
      </YStack>
    </XStack>
  );
}

/**
 * "Chat-Infos": name, kind, description (study rooms only), members and leave/delete.
 * Reads the locally stored chat and members, so it also works offline.
 */
export default function ChatInfoScreen() {
  const { chatId: param } = useLocalSearchParams<{ chatId: string }>();
  const chatId = Number(param);
  const { chat, loading } = useChat(chatId);
  const groupImage = useGroupChatImage(chat);
  const { members } = useChatMembers(chatId);
  const { profiles } = useProfiles();
  const session = useSession();
  const selfUserid = session.status === "signed_in" ? session.account.userid : "";
  const memberUserids = useMemo(() => members.map((member) => member.userid), [members]);
  const { images: avatarImages, error: avatarError } = useProfileAvatarImages(memberUserids);
  const membership = useChatMembership(() => router.dismissTo("/"));
  const syncStatus = useSyncStatus();
  const canQrInvite = chat !== null &&
    canQrInviteChat(chat, syncStatus.status !== "offline");

  const grouped = useMemo(
    () => groupChatMembers(members, profiles, selfUserid),
    [members, profiles, selfUserid],
  );

  if (chat === null) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Chat-Infos" />
        <YStack flex={1} items="center" justify="center" px={Spacing.four}>
          {loading ? <Spinner size="large" color="accent" />
            : <Text color="textSecondary">Dieser Chat ist nicht mehr verfügbar.</Text>}
        </YStack>
      </YStack>
    );
  }

  const name = chatDisplayName({ chat, members, profiles, selfUserid });
  const directPeerUserid = chat.directchat
    ? members.find((member) => member.userid.toLowerCase() !== selfUserid.toLowerCase())?.userid
    : undefined;
  const mayLeave = canLeaveChat(chat);
  const mayDelete = canDeleteChat(chat);
  const leaveDisabled = membership.offline || membership.busy;

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title="Chat-Infos" />
      <ScrollView>
        <YStack px={Spacing.four} pb={Spacing.six} gap={Spacing.four}>
          <YStack items="center" gap={Spacing.two}>
            <Avatar label={`Chatbild von ${name}`} placeholder={initialsOf(name)}
              image={chat.directchat && directPeerUserid
                ? avatarImages[directPeerUserid.toLowerCase()]
                : groupImage}
              userHash={directChatPeerHash(chat, members, profiles, selfUserid)} />
            <H2 color="text" text="center">{name}</H2>
            <Text color="textSecondary">
              {`${chatKindLabel(chat)} · ${memberCountLabel(grouped.joined.length)}`}
            </Text>
            {canSetGroupImage(chat, selfUserid) && (
              <AppearanceImageField label="Gruppenbild ändern" output="png" maxDimension={256}
                onAdd={async (photo) => {
                  try {
                    await publishGroupChatImage(chatId, photo);
                  } catch (issue) {
                    throw new Error(issue instanceof AccessDeniedError ? ACCESS_DENIED_MESSAGE :
                      describeAuthError(issue, "Das Gruppenbild konnte nicht gespeichert werden."));
                  }
                }} />
            )}
          </YStack>

          {canQrInvite && (
            <Button
              backgroundColor="accent"
              color="accentContrast"
              onPress={() => router.push(`/qr-invite/${chatId}` as never)}
            >
              Per QR-Code einladen
            </Button>
          )}

          <YStack gap={Spacing.one}>
            <Text color="text" fontWeight="700">Beschreibung</Text>
            {/* The server has no description field (docs/openapi.yaml). */}
            <Text color="textSecondary">Keine Beschreibung</Text>
          </YStack>

          <YStack gap={Spacing.one}>
            <Text color="text" fontWeight="700">Mitglieder</Text>
            {grouped.joined.map((member) => (
              <MemberLine key={member.userid} member={member} invited={false}
                avatarImage={avatarImages[member.userid.toLowerCase()]}
                userHash={profileHash(profiles, member.userid)} />
            ))}
          </YStack>

          {grouped.invited.length > 0 && (
            <YStack gap={Spacing.one}>
              <Text color="text" fontWeight="700">Eingeladen</Text>
              {grouped.invited.map((member) => (
                <MemberLine key={member.userid} member={member} invited
                  avatarImage={avatarImages[member.userid.toLowerCase()]}
                  userHash={profileHash(profiles, member.userid)} />
              ))}
            </YStack>
          )}
          {!!avatarError && <Text role="alert" color="error">{avatarError}</Text>}

          {(mayLeave || mayDelete) && (
            <YStack gap={Spacing.two}>
              <ChatMembershipStatus membership={membership} />
              {mayLeave && (
                <Button minH={TOUCH_TARGET} backgroundColor="error" color="errorText" disabled={leaveDisabled}
                  aria-label="Chat verlassen" onPress={() => membership.ask({ chat, name, action: "leave" })}
                  icon={membership.busy ? <Spinner color="errorText" /> : undefined}>
                  Chat verlassen
                </Button>
              )}
              {mayDelete && (
                <Button minH={TOUCH_TARGET} backgroundColor="error" color="errorText"
                  disabled={membership.busy || (membership.offline && deleteChatNeedsNetwork(chat))}
                  aria-label="Chat löschen" onPress={() => membership.ask({ chat, name, action: "delete" })}
                  icon={membership.busy ? <Spinner color="errorText" /> : undefined}>
                  Chat löschen
                </Button>
              )}
            </YStack>
          )}
        </YStack>
      </ScrollView>
      <ChatMembershipConfirm membership={membership} />
    </YStack>
  );
}
