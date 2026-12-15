import { useMemo, useState } from "react";
import { FlatList } from "react-native";
import { Button, Separator, Spinner, Text, XStack, YStack } from "tamagui";

import StrictMessageRow from "@/components/strict-message-row";
import { Spacing } from "@/config/layout";
import type { ProjectChatResult, TimelineItem } from "@/envelope";
import type { PendingEvent } from "@/messaging/strictChat";
import type { ProfileRow } from "@/storage/types";
import { canDeleteStrictItem, canEditStrictItem } from "@/utils/message-actions";
import { isReadByAll } from "@/utils/read-marker";
import {
  buildStrictEntries,
  filterTimelineByTag,
  profileName,
  strictEntryKey,
  strictTarget,
  type StrictEntry,
} from "@/utils/strict-timeline";
import type { QuestionSummary } from "@/utils/study-room-questions";

const GROUP_GAP_MS = 5 * 60 * 1000; // 5 minutes

function SystemLine({ text }: Readonly<{ text: string }>) {
  return (
    <YStack w="100%" px={Spacing.three} my={Spacing.two} items="center">
      <YStack
        maxW="90%"
        gap={Spacing.one}
        rounded={Spacing.two}
        px={Spacing.three}
        py={Spacing.two}
        backgroundColor="backgroundSecondary"
      >
        <Text fontSize={12} color="textSecondary">{text}</Text>
      </YStack>
    </YStack>
  );
}

function MutedLine({ text }: Readonly<{ text: string }>) {
  return (
    <YStack w="100%" px={Spacing.three} my={Spacing.one} items="center">
      <Text fontSize={12} color="textSecondary">{text}</Text>
    </YStack>
  );
}

function UnreadDivider() {
  return (
    <XStack w="100%" px={Spacing.three} my={Spacing.two} gap={Spacing.two} items="center">
      <Separator flex={1} borderColor="accent" />
      <Text fontSize={12} color="accent" fontWeight="600">Neue Nachrichten</Text>
      <Separator flex={1} borderColor="accent" />
    </XStack>
  );
}

export default function StrictTimeline({
  projection,
  unreadBoundaryServerId,
  times,
  selfUserid,
  profiles,
  profileAvatarImages,
  isDirectChat,
  loading,
  error,
  highlightedId,
  pending,
  readOnly,
  ownerUserid,
  currentMemberIds,
  canModerate,
  tagFilter,
  onReact,
  onEditTags,
  onReply,
  onOpenMenu,
  onDiscard,
  onEdit,
  onDelete,
  questions,
  onForward,
  onForumVote,
  forumCard = false,
}: Readonly<{
  projection: ProjectChatResult | null;
  /** First unread message captured when this chat screen was opened. */
  unreadBoundaryServerId: number | null;
  times: Readonly<Record<number, number>>;
  selfUserid: string;
  profiles: readonly ProfileRow[];
  profileAvatarImages: Readonly<Record<string, string>>;
  isDirectChat: boolean;
  loading: boolean;
  error: boolean;
  highlightedId: number | null;
  /** Outbox state per virtual server id; a message with an entry is still on its way. */
  pending: Readonly<Record<number, PendingEvent>>;
  /** True when the chat is left or gone: no menu, no swipe, no reaction toggle. */
  readOnly: boolean;
  /** The owner of the chat, for the moderation delete rule. */
  ownerUserid: string | null;
  /** Current owners and members, excluding invitees. */
  currentMemberIds: readonly string[];
  /** True when the signed-in user owns a moderated chat and may delete foreign messages. */
  canModerate: boolean;
  /** Active tag filter of the chat, or null for "Alle Nachrichten". */
  tagFilter: string | null;
  onReact: (target: string, emoji: string, currentlyActive: boolean) => void;
  onEditTags: (target: string, currentDisplays: string[]) => void;
  onReply: (item: TimelineItem) => void;
  onOpenMenu: (item: TimelineItem) => void;
  onDiscard: (clientMessageId: string) => void;
  onEdit: (item: TimelineItem) => void;
  onDelete: (item: TimelineItem) => void;
  /** Study rooms only (ADR-009): questions by target and the two actions. */
  questions?: {
    byTarget: ReadonlyMap<string, QuestionSummary>;
    onToggleVote: (question: QuestionSummary) => void;
    onToggleQuestion: (item: TimelineItem) => void;
    /** True for own, live messages that may be marked as a question. */
    canMark: (item: TimelineItem) => boolean;
  };
  /** ADR-010: forwards an item; the row offers it only for messages with text. */
  onForward?: (item: TimelineItem) => void;
  onForumVote?: (target: string, value: 1 | -1, active: boolean) => void;
  forumCard?: boolean;
}>) {
  const [expandedGroups, setExpandedGroups] = useState<readonly number[]>([]);
  const entries = useMemo(
    () => (projection === null
      ? []
      : buildStrictEntries(
        filterTimelineByTag(projection, tagFilter),
        times,
        unreadBoundaryServerId,
      )),
    [projection, times, tagFilter, unreadBoundaryServerId],
  );

  if (loading) {
    return (
      <YStack flex={1} items="center" justify="center">
        <Spinner size="large" color="accent" />
      </YStack>
    );
  }
  if (projection === null) {
    return (
      <YStack flex={1} items="center" justify="center">
        <Text color={error ? "error" : "textSecondary"}>
          {error ? "Der Chat konnte nicht geladen werden." : "Keine Nachrichten"}
        </Text>
      </YStack>
    );
  }
  if (entries.length === 0) {
    return (
      <YStack flex={1} items="center" justify="center">
        <Text color="textSecondary">
          {forumCard && tagFilter === null ? "Noch keine Kommentare" :
            tagFilter === null ? "Keine Nachrichten" : "Keine Nachrichten mit diesem Tag"}
        </Text>
      </YStack>
    );
  }

  const toggleGroup = (id: number): void => {
    setExpandedGroups((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  // Edit and delete are envelope events, so only live event messages qualify (ADR-008). The
  // predicates also reject a row that is being sent right now.
  const authority = { selfUserid, ownerUserid, moderation: canModerate };
  const editAllowed = (item: TimelineItem): boolean =>
    !readOnly && canEditStrictItem(item, selfUserid, pending[item.serverId]);
  const deleteAllowed = (item: TimelineItem): boolean =>
    !readOnly && canDeleteStrictItem(item, authority, pending[item.serverId]);

  // ADR-009: only study rooms pass `questions`; every other chat renders exactly as before.
  const questionProps = (timelineItem: TimelineItem) => questions === undefined ? {} : {
    question: questions.byTarget.get(strictTarget(timelineItem)),
    onToggleVote: questions.onToggleVote,
    onToggleQuestion: !readOnly && questions.canMark(timelineItem) ? questions.onToggleQuestion : undefined,
  };
  const forwardProps = onForward === undefined || readOnly ? {} : { onForward };

  const renderItem = ({ item, index }: { item: StrictEntry; index: number }) => {
    if (item.kind === "day") return <SystemLine text={item.text} />;
    if (item.kind === "unread") return <UnreadDivider />;

    const older = entries[index + 1];
    const isNewest = index === 0;

    if (item.kind === "outsider") {
      const expanded = expandedGroups.includes(item.group.id);
      return (
        <YStack w="100%" px={Spacing.three} my={Spacing.two} items="center" gap={Spacing.one}>
          <Button
            size="sm"
            variant="quiet"
            aria-expanded={expanded}
            onPress={() => toggleGroup(item.group.id)}
          >
            <Text color="textSecondary" fontSize={12}>
              {item.group.count} Nachrichten von Nicht-Mitgliedern
            </Text>
          </Button>
          {expanded && [...item.items].reverse().map((outsiderItem) => (
            <StrictMessageRow
              key={outsiderItem.serverId}
              item={outsiderItem}
              time={times[outsiderItem.serverId] ?? 0}
              projection={projection}
              selfUserid={selfUserid}
              profiles={profiles}
              profileAvatarImages={profileAvatarImages}
              isGroupChat={!isDirectChat}
              isOwn={false}
              isGroupStart
              isNewest={false}
              highlighted={outsiderItem.serverId === highlightedId}
              readByAll={false}
              pending={pending[outsiderItem.serverId]}
              readOnly={readOnly}
              canEdit={editAllowed(outsiderItem)}
              canDelete={deleteAllowed(outsiderItem)}
              onReact={onReact}
              onEditTags={onEditTags}
              onReply={onReply}
              onOpenMenu={onOpenMenu}
              onDiscard={onDiscard}
              onEdit={onEdit}
              onDelete={onDelete}
              {...questionProps(outsiderItem)}
              {...forwardProps}
              onForumVote={onForumVote}
              forumCard={forumCard}
            />
          ))}
        </YStack>
      );
    }

    const { item: timelineItem, time } = item;
    if (timelineItem.kind === "unreadable") return <MutedLine text="Unlesbare Nachricht" />;
    if (timelineItem.kind === "newer-version") return <MutedLine text="Neuere App-Version nötig" />;
    if (timelineItem.kind === "system") {
      const name = profileName(timelineItem.author, profiles);
      const unverified = timelineItem.participation === "unverified" ? " (nicht verifiziert)" : "";
      const text =
        timelineItem.systemEvent === "joined"
          ? `${name} ist beigetreten${unverified}`
          : timelineItem.systemEvent === "left"
            ? `${name} hat den Chat verlassen${unverified}`
            : `Chat umbenannt in „${timelineItem.renamedTo ?? ""}“${unverified}`;
      return <SystemLine text={text} />;
    }

    const sameAuthor =
      older?.kind === "item" && older.item.author === timelineItem.author;
    const closeInTime = older !== undefined && time - older.time < GROUP_GAP_MS;
    const isGroupStart = !(sameAuthor && closeInTime && older.item.kind === "message");
    return (
      <StrictMessageRow
        item={timelineItem}
        time={time}
        projection={projection}
        selfUserid={selfUserid}
        profiles={profiles}
        profileAvatarImages={profileAvatarImages}
        isGroupChat={!isDirectChat}
        isOwn={timelineItem.author.toLowerCase() === selfUserid.toLowerCase()}
        isGroupStart={isGroupStart}
        isNewest={isNewest}
        highlighted={timelineItem.serverId === highlightedId}
        readByAll={isReadByAll(projection.readMarkers, timelineItem.serverId, currentMemberIds)}
        pending={pending[timelineItem.serverId]}
        readOnly={readOnly}
        canEdit={editAllowed(timelineItem)}
        canDelete={deleteAllowed(timelineItem)}
        onReact={onReact}
        onEditTags={onEditTags}
        onReply={onReply}
        onOpenMenu={onOpenMenu}
        onDiscard={onDiscard}
        onEdit={onEdit}
        onDelete={onDelete}
        {...questionProps(timelineItem)}
        {...forwardProps}
        onForumVote={onForumVote}
        forumCard={forumCard}
      />
    );
  };

  return (
    <FlatList
      data={entries}
      keyExtractor={strictEntryKey}
      renderItem={renderItem}
      inverted
    />
  );
}
