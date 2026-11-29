import { useMemo, useState } from "react";
import { FlatList } from "react-native";
import { Button, Spinner, Text, XStack, YStack } from "tamagui";

import MessageMarkdown from "@/components/message-markdown";
import { reactionLabel } from "@/components/message-reaction-picker";
import { Spacing } from "@/config/layout";
import type { ProjectChatResult, TimelineItem } from "@/envelope";
import type { ProfileRow } from "@/storage/types";
import type { ReactionSummary } from "@/utils/chat-data-view";
import { formatClock } from "@/utils/format-date-times";
import { buildStrictEntries, type StrictEntry } from "@/utils/strict-timeline";

const GROUP_GAP_MS = 5 * 60 * 1000; // 5 minutes
const NO_REACTIONS: ReactionSummary[] = [];
const NO_TAGS: string[] = [];

/** Nickname, else fullname, else the userid. */
function profileName(userid: string, profiles: readonly ProfileRow[]): string {
  const profile = profiles.find((row) => row.userid.toLowerCase() === userid.toLowerCase());
  return profile?.nickname?.trim() || profile?.fullname?.trim() || userid;
}

function reactionSummaries(
  projection: ProjectChatResult,
  key: string,
  selfUserid: string,
): ReactionSummary[] {
  const byEmoji = projection.reactions[key];
  if (byEmoji === undefined) return NO_REACTIONS;
  const self = selfUserid.toLowerCase();
  return Object.entries(byEmoji)
    .map(([emoji, authors]) => ({
      emoji,
      count: authors.length,
      mine: authors.some((author) => author.toLowerCase() === self),
    }))
    .sort((left, right) => (left.emoji < right.emoji ? -1 : left.emoji > right.emoji ? 1 : 0));
}

function tagDisplays(projection: ProjectChatResult, key: string): string[] {
  const tags = projection.tags[key];
  return tags === undefined ? NO_TAGS : tags.map((tag) => tag.display);
}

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

function StrictBubble({
  isOwn,
  isGroupStart,
  isNewest,
  highlighted,
  children,
}: Readonly<{
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  highlighted: boolean;
  children: React.ReactNode;
}>) {
  const topLeftRadius = !isGroupStart || isOwn ? 8 : 0;
  const topRightRadius = !isGroupStart || !isOwn ? 8 : 0;
  return (
    <YStack
      w="100%"
      px={Spacing.three}
      mb={isNewest ? Spacing.two : 0}
      mt={isGroupStart ? Spacing.two : Spacing.one}
      items={isOwn ? "flex-end" : "flex-start"}
    >
      <YStack maxW="90%">
        <YStack
          gap={Spacing.one}
          px={Spacing.three}
          py={Spacing.two}
          borderTopLeftRadius={topLeftRadius}
          borderTopRightRadius={topRightRadius}
          borderBottomLeftRadius={8}
          borderBottomRightRadius={8}
          backgroundColor={isOwn ? "backgroundSelected" : "backgroundElement"}
          borderWidth={highlighted ? 2 : 0}
          borderColor="accent"
        >
          {children}
        </YStack>
      </YStack>
    </YStack>
  );
}

function MessageBody({
  item,
  time,
  projection,
  selfUserid,
  profiles,
  isOwn,
  isGroupStart,
  isNewest,
  highlighted,
}: Readonly<{
  item: TimelineItem;
  time: number;
  projection: ProjectChatResult;
  selfUserid: string;
  profiles: readonly ProfileRow[];
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  highlighted: boolean;
}>) {
  const key = item.eventId ?? `m${item.serverId}`;
  const reactions = reactionSummaries(projection, key, selfUserid);
  const tags = tagDisplays(projection, key);
  const author = profileName(item.author, profiles);
  const unverified = item.participation === "unverified" ? " (nicht verifiziert)" : "";

  return (
    <StrictBubble isOwn={isOwn} isGroupStart={isGroupStart} isNewest={isNewest} highlighted={highlighted}>
      {isGroupStart && !isOwn && (
        <Text fontWeight="600" color="text">{author}{unverified}</Text>
      )}
      {item.source === "plain" && item.displayLabel !== undefined && (
        <Text fontSize={11} color="textSecondary">{item.displayLabel}</Text>
      )}
      {item.deleted === true ? (
        <Text color="textSecondary">Nachricht gelöscht</Text>
      ) : (
        <MessageMarkdown text={item.text ?? ""} />
      )}
      {item.edited === true && (
        <Text fontSize={11} color="textSecondary">bearbeitet</Text>
      )}
      {reactions.length > 0 && (
        <XStack gap={Spacing.one} flexWrap="wrap">
          {reactions.map(({ emoji, count, mine }) => (
            <Text
              key={emoji}
              self="flex-start"
              color="text"
              backgroundColor={mine ? "backgroundSelected" : "backgroundSecondary"}
              rounded={Spacing.one}
              px={Spacing.two}
              py={Spacing.one}
              aria-label={`Reaktion: ${reactionLabel(emoji)}`}
            >
              {count > 1 ? `${emoji} ${count}` : emoji}
            </Text>
          ))}
        </XStack>
      )}
      {tags.length > 0 && (
        <XStack gap={Spacing.one} flexWrap="wrap">
          {tags.map((tag) => (
            <Text
              key={tag}
              color="text"
              backgroundColor="backgroundSecondary"
              px={Spacing.two}
              py={Spacing.one}
              rounded={Spacing.one}
              overflowWrap="anywhere"
            >
              {tag}
            </Text>
          ))}
        </XStack>
      )}
      <Text color="textSecondary" fontSize={11} self="flex-end">
        {formatClock(time)}
      </Text>
    </StrictBubble>
  );
}

export default function StrictTimeline({
  projection,
  times,
  selfUserid,
  profiles,
  loading,
  error,
  highlightedId,
}: Readonly<{
  projection: ProjectChatResult | null;
  times: Readonly<Record<number, number>>;
  selfUserid: string;
  profiles: readonly ProfileRow[];
  loading: boolean;
  error: boolean;
  highlightedId: number | null;
}>) {
  const [expandedGroups, setExpandedGroups] = useState<readonly number[]>([]);
  const entries = useMemo(
    () => (projection === null ? [] : buildStrictEntries(projection.timeline, times)),
    [projection, times],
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
        <Text color="textSecondary">Keine Nachrichten</Text>
      </YStack>
    );
  }

  const toggleGroup = (id: number): void => {
    setExpandedGroups((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  const renderItem = ({ item, index }: { item: StrictEntry; index: number }) => {
    if (item.kind === "day") return <SystemLine text={item.text} />;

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
            <MessageBody
              key={outsiderItem.serverId}
              item={outsiderItem}
              time={times[outsiderItem.serverId] ?? 0}
              projection={projection}
              selfUserid={selfUserid}
              profiles={profiles}
              isOwn={false}
              isGroupStart
              isNewest={false}
              highlighted={outsiderItem.serverId === highlightedId}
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
      older !== undefined && older.kind === "item" && older.item.author === timelineItem.author;
    const closeInTime = older !== undefined && time - older.time < GROUP_GAP_MS;
    return (
      <MessageBody
        item={timelineItem}
        time={time}
        projection={projection}
        selfUserid={selfUserid}
        profiles={profiles}
        isOwn={timelineItem.author.toLowerCase() === selfUserid.toLowerCase()}
        isGroupStart={!(sameAuthor && closeInTime)}
        isNewest={isNewest}
        highlighted={timelineItem.serverId === highlightedId}
      />
    );
  };

  return (
    <FlatList
      data={entries}
      keyExtractor={(entry) =>
        entry.kind === "day"
          ? `day-${entry.text}`
          : entry.kind === "outsider"
            ? `o-${entry.group.id}`
            : `m-${entry.item.serverId}`
      }
      renderItem={renderItem}
      inverted
    />
  );
}
