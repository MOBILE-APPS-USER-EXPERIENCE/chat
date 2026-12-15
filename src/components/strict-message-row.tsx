import { memo, useCallback } from "react";
import { Button, Text, XStack, YStack } from "tamagui";

import { Check, ClockFading, CloudUpload, OctagonX } from "@/components/icons";
import MessageAttachment from "@/components/message-attachment";
import MessageMarkdown from "@/components/message-markdown";
import MessageOptionsButton from "@/components/message-options-button";
import ForumVoteButton from "@/components/forum-vote-button";
import { reactionLabel } from "@/components/message-reaction-picker";
import QuestionVoteButton from "@/components/question-vote-button";
import { Spacing } from "@/config/layout";
import type { ProjectChatResult, TimelineItem } from "@/envelope";
import { useAppearance } from "@/hooks/use-appearance";
import { useMessageSwipe } from "@/hooks/use-message-swipe";
import type { PendingEvent } from "@/messaging/strictChat";
import type { ProfileRow } from "@/storage/types";
import { rainbowIdentityColor } from "@/utils/appearance";
import { profileHash } from "@/utils/chat-actions";
import { initialsOf } from "@/utils/chat-permissions";
import { formatClock } from "@/utils/format-date-times";
import { canForwardText, forwardDisplayText, parseForwardText } from "@/utils/forward-text";
import { describeOutboxError } from "@/utils/strict-outbox";
import {
  profileName,
  reactionSummaries,
  replyQuoteText,
  strictTarget,
  tagDisplays,
} from "@/utils/strict-timeline";
import type { QuestionSummary } from "@/utils/study-room-questions";
import Avatar from "./avatar";

function noop(): void {
  // A read-only chat keeps the bubble inert: swipe and long-press do nothing.
}

function StrictBubble({
  isOwn,
  isGroupStart,
  isNewest,
  highlighted,
  gestureSurface,
  offset,
  onLongPress,
  above,
  forwarded = false,
  photo = false,
  forumCard = false,
  viewProps,
  children,
}: Readonly<{
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  highlighted: boolean;
  gestureSurface?: React.ComponentProps<typeof YStack>;
  offset?: number;
  onLongPress?: () => void;
  /** Shown above the bubble, e.g. "↪ Weitergeleitet von …" (ADR-010). */
  above?: React.ReactNode;
  /** ADR-010: forwarded messages use a slightly darker bubble. */
  forwarded?: boolean;
  photo?: boolean;
  forumCard?: boolean;
  viewProps?: React.ComponentProps<typeof YStack>;
  children: React.ReactNode;
}>) {
  const topLeftRadius = !isGroupStart || isOwn ? 8 : 0;
  const topRightRadius = !isGroupStart || !isOwn ? 8 : 0;
  return (
    <YStack
      flex={forumCard ? 1 : undefined}
      px={Spacing.two}
      {...viewProps}
    >
      {above}
      <YStack w={forumCard ? "100%" : photo ? 420 : undefined} {...gestureSurface}>
        <YStack
          className="message-with-options"
          gap={Spacing.one}
          px={Spacing.three}
          py={Spacing.two}
          x={offset}
          onLongPress={onLongPress}
          borderTopLeftRadius={forumCard ? 8 : topLeftRadius}
          borderTopRightRadius={forumCard ? 8 : topRightRadius}
          borderBottomLeftRadius={8}
          borderBottomRightRadius={8}
          backgroundColor={forumCard ? "backgroundElement" : forwarded
            ? (isOwn ? "forwardedBubbleOwn" : "forwardedBubble")
            : (isOwn ? "backgroundSelected" : "backgroundElement")}
          borderWidth={highlighted ? 2 : 0}
          borderColor="accent"
        >
          {children}
        </YStack>
      </YStack>
    </YStack>
  );
}

/** The outbox state of a pending message: the same icons and texts as the foreign pending row. */
function PendingStatus({ pending }: Readonly<{ pending: PendingEvent }>) {
  return (
    <XStack gap={Spacing.two} items="center" justify="flex-end">
      {pending.status === "failed" && (
        <Text color="error" fontSize={12}>
          {describeOutboxError(pending.lastError)}
        </Text>
      )}
      <Text color="textSecondary" fontSize={11} self="flex-end">
        {formatClock(pending.createdAt)}
      </Text>
      {pending.status === "pending" && (
        <ClockFading color="textSecondary" size={12} aria-label="Wird gesendet" />
      )}
      {pending.status === "sending" && (
        <CloudUpload color="textSecondary" size={12} aria-label="Wird gerade gesendet" />
      )}
      {pending.status === "failed" && pending.lastError !== "offline" ? (
        <OctagonX color="textSecondary" size={12} aria-label="Senden fehlgeschlagen" />
      ) : (
        pending.status === "failed" && (
          <ClockFading color="textSecondary" size={12} aria-label="Keine Verbindung" />
        )
      )}
    </XStack>
  );
}

/**
 * One message of a strict chat: quote block, text, reactions, tags and the outbox state of a
 * pending message. Reactions and tags are shared events here, so the chips toggle the own
 * reaction and the options menu says so.
 */
const StrictMessageRow = memo(function StrictMessageRow({
  item,
  time,
  projection,
  selfUserid,
  profiles,
  profileAvatarImages,
  isGroupChat,
  isOwn,
  isGroupStart,
  isNewest,
  highlighted,
  readByAll,
  pending,
  readOnly,
  canEdit,
  canDelete,
  onReact,
  onEditTags,
  onReply,
  onOpenMenu,
  onDiscard,
  onEdit,
  onDelete,
  question,
  onToggleVote,
  onToggleQuestion,
  onForward,
  onForumVote,
  forumCard = false,
}: Readonly<{
  item: TimelineItem;
  time: number;
  projection: ProjectChatResult;
  selfUserid: string;
  profiles: readonly ProfileRow[];
  profileAvatarImages: Readonly<Record<string, string>>;
  isGroupChat: boolean;
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  highlighted: boolean;
  readByAll: boolean;
  pending: PendingEvent | undefined;
  /** True when the chat is left or gone: no menu, no swipe, no reaction toggle. */
  readOnly: boolean;
  /** True when the item may be edited (own live event message, not being sent). */
  canEdit: boolean;
  /** True when the item may be deleted (own message, or the owner in a moderated chat). */
  canDelete: boolean;
  onReact: (target: string, emoji: string, currentlyActive: boolean) => void;
  onEditTags: (target: string, currentDisplays: string[]) => void;
  onReply: (item: TimelineItem) => void;
  onOpenMenu: (item: TimelineItem) => void;
  onDiscard: (clientMessageId: string) => void;
  onEdit: (item: TimelineItem) => void;
  onDelete: (item: TimelineItem) => void;
  /** Study rooms only (ADR-009): set when this message is a question. */
  question?: QuestionSummary;
  onToggleVote?: (question: QuestionSummary) => void;
  /** Study rooms only: set for own messages that may be marked as a question. */
  onToggleQuestion?: (item: TimelineItem) => void;
  /** ADR-010: set when the item can be forwarded. */
  onForward?: (item: TimelineItem) => void;
  onForumVote?: (target: string, value: 1 | -1, active: boolean) => void;
  forumCard?: boolean;
}>) {
  const target = strictTarget(item);
  const forward = item.deleted === true ? null : parseForwardText(item.text);
  const reactions = reactionSummaries(projection, target, selfUserid);
  const tags = tagDisplays(projection, target);
  const author = profileName(item.author, profiles);
  const authorHash = profileHash(profiles, item.author);
  const { mode } = useAppearance();
  const authorColor = rainbowIdentityColor(authorHash || initialsOf(author), mode);
  const unverified = item.participation === "unverified" ? " (nicht verifiziert)" : "";
  // Only a queued message becomes a bubble; a queued reaction, tag, edit or delete is already
  // part of the overlay and is reported by the banner instead.
  const outbox = pending?.eventType === "message" ? pending : undefined;
  const downloadable = item.deleted === true ? undefined : item.attachments?.filter(
    (attachment) => !!attachment.serverId,
  );
  const reply = useCallback(() => onReply(item), [item, onReply]);
  const openMenu = useCallback(() => onOpenMenu(item), [item, onOpenMenu]);
  const gesture = useMessageSwipe(readOnly ? noop : reply, readOnly && !downloadable?.length ? noop : openMenu);
  const editTags = useCallback(() => onEditTags(target, tags), [onEditTags, target, tags]);
  const edit = useCallback(() => onEdit(item), [item, onEdit]);
  const remove = useCallback(() => onDelete(item), [item, onDelete]);
  const react = useCallback(
    (emoji: string) => onReact(target, emoji, reactions.some((entry) => entry.emoji === emoji && entry.mine)),
    [onReact, target, reactions],
  );

  return (
    <XStack
      w="100%"
      mb={isNewest ? Spacing.two : 0}
      mt={isGroupStart ? Spacing.two : Spacing.one}
      flexDirection={isOwn && !forumCard ? "row-reverse" : "row"}
    >
      {!forumCard && !isOwn && isGroupChat && (
        <XStack w={Spacing.six} h={Spacing.six} items="center" justify="center">
          {isGroupStart && (
            <Avatar h={Spacing.six} w={Spacing.six}
              label={`Profilbild von ${author}`} placeholder={initialsOf(author)}
              image={profileAvatarImages[item.author.toLowerCase()]}
              userHash={authorHash} identity={author} />
          )}
        </XStack>
      )}
      <StrictBubble
        isOwn={isOwn}
        isGroupStart={isGroupStart}
        isNewest={isNewest}
        highlighted={highlighted}
        gestureSurface={gesture.surface}
        offset={gesture.offset}
        onLongPress={gesture.onLongPress}
        forwarded={forward !== null}
        photo={item.deleted !== true && item.attachments?.some(({ kind, serverId }) => kind === "photo" && !!serverId)}
        forumCard={forumCard}
        above={forward === null ? undefined : (
          <Text fontSize={11} color="textSecondary">{`↪ Weitergeleitet von ${forward.author}`}</Text>
        )}
      >
        <XStack gap={Spacing.two} items="center" justify="flex-start">
          {(forumCard || (isGroupStart && !isOwn && isGroupChat)) && (
            <Text fontWeight="600" color={authorColor}>{author}{unverified}</Text>
          )}
          {question && <Text color="accent" fontSize={11} fontWeight="700">{isOwn ? "Meine Frage" : "fragt:"}</Text>}
        </XStack>
        {item.replyTo !== null && item.replyTo !== undefined && (
          <YStack
            backgroundColor="backgroundSecondary"
            borderLeftWidth={2}
            borderLeftColor="accent"
            px={Spacing.two}
            py={Spacing.one}
          >
            <Text color="textSecondary" fontSize={12} numberOfLines={1}>
              {replyQuoteText(projection.timeline, item.replyTo)}
            </Text>
          </YStack>
        )}
        {item.deleted === true ? (
          <Text color="textSecondary">Nachricht gelöscht</Text>
        ) : (
          <>
            {!!item.text && <MessageMarkdown text={forwardDisplayText(item.text)} />}
            {item.attachments?.map((attachment) => (
              <MessageAttachment key={attachment.kind} attachment={attachment} pending={outbox !== undefined} />
            ))}
          </>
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
                onPress={readOnly ? undefined : () => onReact(target, emoji, mine)}
                aria-label={`Reaktion umschalten: ${reactionLabel(emoji)}`}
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
        <XStack gap={Spacing.two} items="center" justify="space-between" mr={-Spacing.two}>
          {question && (
            <QuestionVoteButton votes={question.votes} active={question.votedBySelf}
              onPress={question.isOwn || readOnly || !onToggleVote ? undefined : () => onToggleVote(question)} />
          )}
          {onForumVote && item.kind === "message" && item.deleted !== true && (
            <ForumVoteButton
              score={projection.forumVotes?.[target]?.score ?? 0}
              ownVote={projection.forumVotes?.[target]?.ownVote ?? null}
              onVote={readOnly || isOwn || item.eventId === null || pending !== undefined ||
                item.participation === "outsider" ? undefined : (value) =>
                  onForumVote(target, value, projection.forumVotes?.[target]?.ownVote !== value)}
            />
          )}
          {(!readOnly || !!downloadable?.length) && (
            <MessageOptionsButton
              messageId={item.serverId}
              attachments={downloadable}
              readOnly={readOnly}
              onEditTags={editTags}
              reactions={reactions.map(({ emoji }) => emoji)}
              onReact={react}
              onReply={reply}
              shared
              onEdit={canEdit ? edit : undefined}
              onDelete={canDelete ? remove : undefined}
              onToggleQuestion={onToggleQuestion ? () => onToggleQuestion(item) : undefined}
              isQuestion={question !== undefined}
              onForward={onForward && canForwardText(item.text, item.deleted === true)
                ? () => onForward(item) : undefined}
            />
          )}
          {outbox === undefined ? (

            <XStack gap={Spacing.two} items="center" justify="flex-end">
              <Text color="textSecondary" fontSize={11} self="flex-end">
                {formatClock(time)}
              </Text>
              {isOwn && (
                <Check
                  color={readByAll ? "accent" : "textSecondary"}
                  size={12}
                  aria-label={readByAll ? "Gelesen" : "Gesendet"}
                />
              )}
            </XStack>
          ) : (
            <PendingStatus pending={outbox} />
          )}
        </XStack>
        {outbox?.status === "failed" && (
          <Button
            py={Spacing.one}
            px={Spacing.two}
            self="flex-end"
            backgroundColor="error"
            color="errorText"
            onPress={() => onDiscard(outbox.clientMessageId)}
          >
            Verwerfen
          </Button>
        )}
      </StrictBubble>

    </XStack>
  );
});

export default StrictMessageRow;
