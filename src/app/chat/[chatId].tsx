import { Button, TextArea } from "@/components/controls";
import type { TamaguiElement } from "@tamagui/web";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  KeyboardAvoidingView,
  type ImageStyle,
} from "react-native";
import { isWeb, Spinner, Text, XStack, YStack } from "tamagui";

import { openChatInfo } from "@/components/chat-row-actions";
import ConfirmDialog from "@/components/confirm-dialog";
import EditMessageBanner from "@/components/edit-message-banner";
import Header from "@/components/header";
import {
  Check,
  ClockFading,
  CloudUpload,
  OctagonX,
  SendHorizontal,
  UserPlus,
} from "@/components/icons";
import MessageMarkdown from "@/components/message-markdown";
import MessageOptionsButton from "@/components/message-options-button";
import MessageReactionPicker, {
  reactionLabel,
} from "@/components/message-reaction-picker";
import {
  ChatSearchNavigation,
  MessageSearchInput,
} from "@/components/message-search";
import {
  MessageTagEditor,
  MessageTagFilter,
} from "@/components/message-tag-controls";
import QuestionPin from "@/components/question-pin";
import StrictTimeline from "@/components/strict-timeline";
import { Spacing } from "@/config/layout";
import type { TimelineItem } from "@/envelope";
import { legacyReference, strictInfoOf } from "@/envelope";
import { useAppearance } from "@/hooks/use-appearance";
import { useChat } from "@/hooks/use-chat";
import { useChatData } from "@/hooks/use-chat-data";
import { useChatMembers } from "@/hooks/use-chat-members";
import { useChatTimeline } from "@/hooks/use-chat-timeline";
import { useChatUpgrade } from "@/hooks/use-chat-upgrade";
import { useMenuAccessibility } from "@/hooks/use-menu-accessibility";
import { useMessageDelete } from "@/hooks/use-message-delete";
import { useMessageEdit } from "@/hooks/use-message-edit";
import { useMessageSearch } from "@/hooks/use-message-search";
import { useMessageSwipe } from "@/hooks/use-message-swipe";
import { useMessages, useTaggedMessages } from "@/hooks/use-messages";
import { useOutbox } from "@/hooks/use-outbox";
import { useProfileImages } from "@/hooks/use-profile-images";
import { useProfiles } from "@/hooks/use-profiles";
import { PendingOutboxError } from "@/messaging/errors";
import { isPrivateChat, setForwardSource } from "@/messaging/forward-message";
import { chatWriter, localData, syncRuntime } from "@/messaging/runtime";
import { useSession } from "@/session/useSession";
import type { OutboxRow, RawMessage } from "@/storage/types";
import { chatAccess } from "@/utils/chat-access";
import {
  chatDisplayName,
  chatTitle,
  describeChatActionError,
} from "@/utils/chat-actions";
import {
  chatTagList,
  messageIdsWithTag,
  reactionsByMessageId,
  tagsByMessageId,
  type ReactionSummary,
} from "@/utils/chat-data-view";
import { formatClock } from "@/utils/format-date-times";
import {
  formatMessageSelection,
  type MessageFormat,
  type MessageSelection,
} from "@/utils/format-message-selection";
import {
  canForwardText,
  forwardDisplayText,
  isForwardedText,
  parseForwardText,
} from "@/utils/forward-text";
import {
  canDeleteStrictItem,
  canEditStrictItem,
  deleteTargetOf,
  editTargetOf,
  isEditChange,
  type EditTarget,
} from "@/utils/message-actions";
import { replyPreview, replyText } from "@/utils/message-reply";
import { displayMessageText } from "@/utils/message-text";
import {
  describeOutboxError,
  describeSendError,
  failedNonMessageEvents,
} from "@/utils/strict-outbox";
import {
  profileName,
  projectionTagList,
  reactionSummaries,
  strictReplyPreview,
  strictTarget,
  tagDisplays,
} from "@/utils/strict-timeline";
import { parseStudyRoomName } from "@/utils/study-room-name";
import { parseCourseChatName } from "@/utils/course-chat-name";
import {
  questionSummaries,
  type QuestionSummary,
} from "@/utils/study-room-questions";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const GROUP_GAP_MS = 5 * 60 * 1000; // 5 minutes
/** Maximum length of one message text in a strict chat (envelope spec section 4). */
const STRICT_MAX_MESSAGE_LENGTH = 8000;
const NO_TAGS: string[] = [];
const NO_EMOJI: string[] = [];
const NO_REACTIONS: ReactionSummary[] = [];

function getAuthorId(entry: ListEntry | undefined, currentUserId: string) {
  if (!entry || entry.kind === "day") return undefined;
  return entry.kind === "message" ? entry.message.userid : currentUserId;
}

function getTimestamp(entry: ListEntry | undefined): number | undefined {
  if (!entry || entry.kind === "day") return undefined;
  return entry.kind === "message"
    ? (entry.message.sentAt ?? entry.message.receivedAt)
    : entry.row.createdAt;
}

function Bubble({
  isOwn,
  isGroupStart,
  isNewest,
  children,
  gestureSurface,
  offset,
  above,
  ...rest
}: Readonly<{
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  children: React.ReactNode;
  gestureSurface?: React.ComponentProps<typeof YStack>;
  offset?: number;
  /** Shown above the bubble, e.g. "↪ Weitergeleitet von …" (ADR-010). */
  above?: React.ReactNode;
}> &
  React.ComponentProps<typeof YStack>) {
  return (
    <YStack
      w="100%"
      px={Spacing.three}
      mb={isNewest ? Spacing.two : 0}
      mt={isGroupStart ? Spacing.two : Spacing.one}
      items={isOwn ? "flex-end" : "flex-start"}
    >
      {above}
      <YStack maxW="90%" {...gestureSurface}>
        <YStack
          gap={Spacing.one}
          px={Spacing.three}
          py={Spacing.two}
          x={offset}
          {...rest}
        >
          {children}
        </YStack>
      </YStack>
    </YStack>
  );
}

const MessageRow = memo(function MessageRow({
  message,
  isOwn,
  isGroupStart,
  isNewest,
  tags,
  onOpenMenu,
  onEditTags,
  reactions,
  onReact,
  onReply,
  highlighted,
  onForward,
}: Readonly<{
  message: RawMessage;
  isOwn: boolean;
  isGroupStart: boolean;
  isNewest: boolean;
  tags: readonly string[];
  onOpenMenu: (message: RawMessage) => void;
  onEditTags?: (id: number) => void;
  reactions: readonly ReactionSummary[];
  onReact: (id: number, emoji: string) => void;
  onReply: (message: RawMessage) => void;
  highlighted: boolean;
  /** ADR-010: forwards the message; offered only for messages with text. */
  onForward?: (message: RawMessage) => void;
}>) {
  const {
    settings: {
      surfaces: { bubbleRadius },
    },
  } = useAppearance();
  const topLeftRadius = !isGroupStart || isOwn ? bubbleRadius : 0;
  const topRightRadius = !isGroupStart || !isOwn ? bubbleRadius : 0;
  const openMenu = useCallback(
    () => onOpenMenu(message),
    [message, onOpenMenu],
  );
  const reply = useCallback(() => onReply(message), [message, onReply]);
  const gesture = useMessageSwipe(reply, openMenu);
  const menuA11y = useMenuAccessibility(openMenu);
  const forward = parseForwardText(displayMessageText(message));

  return (
    <Bubble
      above={
        forward === null ? undefined : (
          <Text
            fontSize={11}
            color="textSecondary"
          >{`↪ Weitergeleitet von ${forward.author}`}</Text>
        )
      }
      onLongPress={gesture.onLongPress}
      {...menuA11y}
      gestureSurface={gesture.surface}
      offset={gesture.offset}
      className="message-with-options"
      isOwn={isOwn}
      isGroupStart={isGroupStart}
      isNewest={isNewest}
      borderTopLeftRadius={topLeftRadius}
      borderTopRightRadius={topRightRadius}
      borderBottomLeftRadius={bubbleRadius}
      borderBottomRightRadius={bubbleRadius}
      backgroundColor={
        forward !== null
          ? isOwn
            ? "forwardedBubbleOwn"
            : "forwardedBubble"
          : isOwn
            ? "backgroundSelected"
            : "backgroundElement"
      }
      borderWidth={highlighted ? 2 : 0}
      borderColor="accent"
    >
      {isGroupStart && !isOwn && (
        <Text fontWeight="600" color="text">
          {message.userNick ?? message.userFullname ?? message.userid}
        </Text>
      )}
      <MessageMarkdown text={forwardDisplayText(displayMessageText(message))} />
      {reactions.length > 0 && (
        <XStack gap={Spacing.one} flexWrap="wrap">
          {reactions.map(({ emoji, count, mine }) => (
            <Text
              key={emoji}
              self="flex-start"
              color="text"
              backgroundColor={
                mine ? "backgroundSelected" : "backgroundSecondary"
              }
              rounded={bubbleRadius}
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
              rounded={bubbleRadius}
              overflowWrap="anywhere"
            >
              {tag}
            </Text>
          ))}
        </XStack>
      )}

      <XStack
        gap={Spacing.two}
        items="center"
        justify="space-between"
        mr={-Spacing.two}
      >
        {onEditTags && (
          <MessageOptionsButton
            messageId={message.id}
            onEditTags={() => onEditTags(message.id)}
            reactions={reactions.map(({ emoji }) => emoji)}
            onReact={(emoji) => onReact(message.id, emoji)}
            onReply={reply}
            shared={false}
            onForward={
              onForward && canForwardText(displayMessageText(message))
                ? () => onForward(message)
                : undefined
            }
          />
        )}
        <XStack gap={Spacing.two} items="center" justify="flex-end">
          <Text color="textSecondary" fontSize={11} self="flex-end">
            {formatClock(message.sentAt ?? message.receivedAt)}
          </Text>
          {isOwn && <Check color="textSecondary" size={12} />}
        </XStack>
      </XStack>
    </Bubble>
  );
});

function PendingRow({
  row,
  isGroupStart,
  isNewest,
  isReadOnly,
  onDiscard,
  onEdit,
}: Readonly<{
  row: OutboxRow;
  isGroupStart: boolean;
  isNewest: boolean;
  isReadOnly: boolean;
  onDiscard: (row: OutboxRow) => void;
  onEdit: (row: OutboxRow) => void;
}>) {
  const {
    settings: {
      surfaces: { bubbleRadius },
    },
  } = useAppearance();
  return (
    <Bubble
      isOwn
      isGroupStart={isGroupStart}
      isNewest={isNewest}
      borderTopLeftRadius={bubbleRadius}
      borderTopRightRadius={isGroupStart ? 0 : bubbleRadius}
      borderBottomLeftRadius={bubbleRadius}
      borderBottomRightRadius={bubbleRadius}
      backgroundColor={
        isForwardedText(row.text) ? "forwardedBubbleOwn" : "backgroundSelected"
      }
      above={
        parseForwardText(row.text) === null ? undefined : (
          <Text
            fontSize={11}
            color="textSecondary"
          >{`↪ Weitergeleitet von ${parseForwardText(row.text)?.author ?? ""}`}</Text>
        )
      }
    >
      <MessageMarkdown text={forwardDisplayText(row.text)} />

      <XStack
        gap={Spacing.two}
        items="center"
        justify="flex-end"
        mr={-Spacing.two}
      >
        {row.status !== "sending" &&
          (row.status === "failed" || isReadOnly) && (
            <Text color="error" fontSize={12}>
              {describeOutboxError(row.lastError)}
            </Text>
          )}
        <Text color="textSecondary" fontSize={11} self="flex-end">
          {formatClock(row.createdAt)}
        </Text>
        {row.status === "pending" && (
          <ClockFading
            color="textSecondary"
            size={12}
            aria-label="Wird gesendet"
          />
        )}
        {row.status === "sending" && (
          <CloudUpload
            color="textSecondary"
            size={12}
            aria-label="Wird gerade gesendet"
          />
        )}
        {row.status === "failed" && row.lastError !== "offline" ? (
          <OctagonX
            color="textSecondary"
            size={12}
            aria-label="Senden fehlgeschlagen"
          />
        ) : (
          row.status === "failed" && (
            <ClockFading
              color="textSecondary"
              size={12}
              aria-label="Keine Verbindung"
            />
          )
        )}
      </XStack>
      {row.status === "failed" && (
        <Button
          py={Spacing.one}
          px={Spacing.two}
          self="flex-end"
          backgroundColor="error"
          color="errorText"
          onPress={() => onDiscard(row)}
        >
          Verwerfen
        </Button>
      )}
      {/* A row that is being sent right now cannot be changed; the outbox reports "busy". */}
      {/* ADR-010: a forwarded message cannot be edited. */}
      {!isReadOnly &&
        (row.status === "pending" || row.status === "failed") &&
        !isForwardedText(row.text) && (
          <Button
            py={Spacing.one}
            px={Spacing.two}
            self="flex-end"
            variant="quiet"
            onPress={() => onEdit(row)}
          >
            Bearbeiten
          </Button>
        )}
    </Bubble>
  );
}

function SystemMessageRow({ text }: { text: string }) {
  const {
    settings: {
      surfaces: { bubbleRadius },
    },
  } = useAppearance();
  return (
    <YStack w="100%" px={Spacing.three} my={Spacing.two} items="center">
      <YStack
        maxW="90%"
        gap={Spacing.one}
        rounded={bubbleRadius}
        px={Spacing.three}
        py={Spacing.two}
        backgroundColor="backgroundSecondary"
        color="textSecondary"
      >
        <Text fontSize={12}>{text}</Text>
      </YStack>
    </YStack>
  );
}

type ListEntry =
  | { kind: "message"; message: RawMessage }
  | { kind: "pending"; row: OutboxRow }
  | { kind: "day"; text: string };

/**
 * The reply draft of the composer. `target` is the envelope reference of the quoted message and
 * is only set in a strict chat, where the quote travels as a structured `replyTo` instead of the
 * markdown quote of a foreign chat.
 */
type ReplyDraft = { author: string; text: string; target: string | null };

/** The message whose tags the strict tag editor is editing. */
type StrictTagTarget = { target: string; currentDisplays: string[] };

/** The message the options menu belongs to: a foreign row or a strict timeline item. */
type MenuTarget =
  | { kind: "foreign"; message: RawMessage }
  | { kind: "strict"; item: TimelineItem };

export default function ChatScreen() {
  const { chatId: chatIdParam, messageId } = useLocalSearchParams<{
    chatId: string;
    messageId?: string;
  }>();
  const chatId = Number(chatIdParam);
  const target = Number(messageId);
  const initialTargetId =
    Number.isSafeInteger(target) && target > 0 ? target : null;
  const session = useSession();
  if (session.status !== "signed_in") return null;
  return (
    <ChatContent
      key={`${session.account.id}:${chatId}:${initialTargetId ?? "latest"}`}
      chatId={chatId}
      accountId={session.account.id}
      currentUserId={session.account.userid}
      initialTargetId={initialTargetId}
    />
  );
}

const chatBackgroundStyle: ImageStyle = { width: "100%", height: "100%" };

function ChatContent({
  chatId,
  accountId,
  currentUserId,
  initialTargetId,
}: Readonly<{
  chatId: number;
  accountId: string;
  currentUserId: string;
  initialTargetId: number | null;
}>) {
  const { chat, loading: chatLoading } = useChat(chatId);
  const { background } = useProfileImages(accountId);
  const { font } = useAppearance();
  const { upgrading } = useChatUpgrade(chatId);
  const access = chat === null ? null : chatAccess(chat);
  const isReadOnly = access !== null && access !== "active";
  const readOnlyNotice =
    access === "removed"
      ? "Du bist nicht mehr Mitglied dieses Chats. Der Verlauf bleibt lesbar."
      : access === "deleted"
        ? "Dieser Chat wurde gelöscht. Der Verlauf bleibt lesbar."
        : null;
  const [targetId, setTargetId] = useState(initialTargetId);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const searching = searchQuery.trim().length > 0;
  const searchResult = useMessageSearch(accountId, searchQuery, {
    chatId,
    selfUserid: currentUserId,
  });
  const searchCount = searchResult?.hits.length;
  const activeIndex = Math.min(
    searchIndex,
    Math.max(0, (searchCount ?? 0) - 1),
  );
  const activeTargetId =
    (searching ? searchResult?.hits[activeIndex]?.message.id : undefined) ??
    targetId;
  const { messages, loading, loadOlder } = useMessages(chatId, {
    targetId: activeTargetId,
  });
  const outbox = useOutbox(chatId);
  const timeline = useChatTimeline(chatId, currentUserId, outbox.pending);

  const strict =
    timeline.strict || (chat !== null && strictInfoOf(chat) !== null);
  // ADR-009: questions and upvotes only in study rooms, and only as events of a strict chat.
  const isStudyRoom =
    strict && chat !== null && parseStudyRoomName(chatTitle(chat)) !== null;
  // ADR-011: the main lab chat of a module links to its lab groups.
  const labCourse = chat !== null ? parseCourseChatName(chatTitle(chat)) : null;
  const isLabMainChat = labCourse?.kind === "labor" && labCourse.group === null;
  const { sending, send, discard } = outbox;
  const pending = outbox.pending;
  const [text, setText] = useState("");
  const inputRef = useRef<TamaguiElement>(null);
  const [selection, setSelection] = useState<MessageSelection>();
  const [restoredSelection, setRestoredSelection] =
    useState<MessageSelection>();
  const [error, setError] = useState<string>();
  const [inputHeight, setInputHeight] = useState(44);
  const [discardClientMessageId, setDiscardClientMessageId] = useState<
    string | null
  >(null);
  const chatData = useChatData(chatId);
  const [reactionError, setReactionError] = useState<string>();
  const [quote, setQuote] = useState<ReplyDraft | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingTarget, setEditingTarget] = useState<StrictTagTarget | null>(
    null,
  );
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [discardFailedVisible, setDiscardFailedVisible] = useState(false);
  const [leaveVisible, setLeaveVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const {
    target: editTarget,
    saving: editSaving,
    error: editError,
    start: beginEdit,
    cancel: cancelEditMode,
    save: saveEdit,
  } = useMessageEdit(chatId);
  const {
    target: deleteTarget,
    deleting,
    error: deleteError,
    request: requestDelete,
    cancel: cancelDelete,
    confirm: confirmDelete,
    retry: retryDelete,
  } = useMessageDelete(chatId);
  /** The draft that was in the composer before edit mode started; restored on cancel and save. */
  const draftBeforeEdit = useRef("");
  const { profiles } = useProfiles();
  const { members } = useChatMembers(chatId);
  const insets = useSafeAreaInsets();

  const tagsByMessage = useMemo(
    () => tagsByMessageId(chatData.tags),
    [chatData.tags],
  );
  const reactionsByMessage = useMemo(
    () => reactionsByMessageId(chatData.reactions, currentUserId),
    [chatData.reactions, currentUserId],
  );
  const chatTags = useMemo(() => chatTagList(chatData.tags), [chatData.tags]);
  // A tag that no longer exists (its last message lost it) falls back to "Alle Nachrichten".
  const activeTag =
    selectedTag !== null && chatTags.includes(selectedTag) ? selectedTag : null;
  const taggedIds = useMemo(
    () =>
      searching || activeTag === null
        ? null
        : messageIdsWithTag(chatData.tags, activeTag),
    [searching, activeTag, chatData.tags],
  );
  const taggedResult = useTaggedMessages(chatId, taggedIds);

  /** Leaves edit mode and puts the draft back that was in the composer before it started. */
  const cancelEdit = useCallback(() => {
    // Called from reply and tag editing too, so it must not touch the composer outside edit mode.
    if (editTarget === null) return;
    cancelEditMode();
    setText(draftBeforeEdit.current);
    setSelection(undefined);
    setRestoredSelection(undefined);
  }, [cancelEditMode, editTarget]);

  /** Opens edit mode for a sent message or an unsent outbox row (ADR-008). */
  const startEdit = useCallback(
    (next: EditTarget) => {
      draftBeforeEdit.current = text;
      beginEdit(next);
      setEditingMessageId(null);
      setEditingTarget(null);
      setText(next.text);
      setSelection(undefined);
      setRestoredSelection(undefined);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [beginEdit, text],
  );

  const startStrictEdit = useCallback(
    (item: TimelineItem) => {
      startEdit(editTargetOf(item, timeline.pending[item.serverId]));
    },
    [startEdit, timeline.pending],
  );

  const startPendingEdit = useCallback(
    (row: OutboxRow) => {
      startEdit({
        kind: "pending",
        clientMessageId: row.clientMessageId,
        text: row.text ?? "",
      });
    },
    [startEdit],
  );

  const startStrictDelete = useCallback(
    (item: TimelineItem) => {
      requestDelete(
        deleteTargetOf(item, timeline.pending[item.serverId], currentUserId),
      );
    },
    [requestDelete, timeline.pending, currentUserId],
  );

  /** Saves the edit instead of sending. The draft of the composer comes back afterwards. */
  async function handleSaveEdit() {
    if (editTarget === null) return;
    const saved = await saveEdit(text);
    if (!saved) return;
    setText(draftBeforeEdit.current);
    setSelection(undefined);
    setRestoredSelection(undefined);
  }

  const startReply = useCallback(
    (message: RawMessage) => {
      setQuote({ ...replyPreview(message, currentUserId), target: null });
      setEditingMessageId(null);
      cancelEdit();
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [currentUserId, cancelEdit],
  );

  const reactToMessage = useCallback(
    (id: number, emoji: string) => {
      setReactionError(undefined);
      void localData
        .toggleReaction(chatId, legacyReference(id), emoji)
        .catch(() => {
          setReactionError("Reaktion konnte nicht gespeichert werden.");
        });
    },
    [chatId],
  );

  const strictTags = useMemo(
    () =>
      timeline.projection === null
        ? []
        : projectionTagList(timeline.projection),
    [timeline.projection],
  );
  // A tag that no longer exists (its last message lost it) falls back to "Alle Nachrichten".
  const activeStrictTag =
    selectedTag !== null && strictTags.includes(selectedTag)
      ? selectedTag
      : null;

  const startStrictReply = useCallback(
    (item: TimelineItem) => {
      setQuote(strictReplyPreview(item, profiles, currentUserId));
      setEditingTarget(null);
      cancelEdit();
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [profiles, currentUserId, cancelEdit],
  );

  const reactToStrictMessage = useCallback(
    (target: string, emoji: string, currentlyActive: boolean) => {
      setReactionError(undefined);
      void chatWriter
        .toggleReaction(chatId, target, emoji, currentlyActive)
        .catch(() => {
          setReactionError("Aktion konnte nicht gespeichert werden.");
        });
    },
    [chatId],
  );

  const studyQuestions = useMemo(
    () =>
      isStudyRoom && timeline.projection !== null
        ? questionSummaries(timeline.projection, currentUserId)
        : [],
    [isStudyRoom, timeline.projection, currentUserId],
  );
  const questionsByTarget = useMemo(
    () =>
      new Map(studyQuestions.map((question) => [question.target, question])),
    [studyQuestions],
  );
  const toggleVote = useCallback(
    (question: QuestionSummary) => {
      setReactionError(undefined);
      void chatWriter
        .setVote(chatId, question.target, !question.votedBySelf)
        .catch(() => {
          setReactionError("Stimme konnte nicht gespeichert werden.");
        });
    },
    [chatId],
  );
  const toggleQuestion = useCallback(
    (item: TimelineItem) => {
      setReactionError(undefined);
      const target = strictTarget(item);
      void chatWriter
        .setQuestion(chatId, target, !questionsByTarget.has(target))
        .catch(() => {
          setReactionError("Frage konnte nicht gespeichert werden.");
        });
    },
    [chatId, questionsByTarget],
  );
  /** Own, live, already sent messages can be marked as a question. */
  const canMarkQuestion = useCallback(
    (item: TimelineItem) =>
      item.kind === "message" &&
      item.deleted !== true &&
      item.author.toLowerCase() === currentUserId.toLowerCase() &&
      timeline.pending[item.serverId] === undefined,
    [currentUserId, timeline.pending],
  );
  const timelineQuestions = useMemo(
    () =>
      isStudyRoom
        ? {
            byTarget: questionsByTarget,
            onToggleVote: toggleVote,
            onToggleQuestion: toggleQuestion,
            canMark: canMarkQuestion,
          }
        : undefined,
    [
      isStudyRoom,
      questionsByTarget,
      toggleVote,
      toggleQuestion,
      canMarkQuestion,
    ],
  );

  const editStrictTags = useCallback(
    (target: string, currentDisplays: string[]) => {
      setEditingMessageId(null);
      setEditingTarget({ target, currentDisplays });
      cancelEdit();
    },
    [cancelEdit],
  );

  /** Opens the tag editor of a foreign message; edit mode ends and the draft comes back. */
  const editForeignTags = useCallback(
    (id: number) => {
      setEditingTarget(null);
      setEditingMessageId(id);
      cancelEdit();
    },
    [cancelEdit],
  );

  /** ADR-010: remembers the message and opens "Weiterleiten an …". */
  const openForward = useCallback(
    (author: string, text: string) => {
      if (chat === null) return;
      setForwardSource({
        sourceChatId: chatId,
        sourceIsPrivate: isPrivateChat(chat),
        author,
        text,
      });
      router.push("/forward");
    },
    [chat, chatId],
  );
  const forwardStrictItem = useCallback(
    (item: TimelineItem) =>
      openForward(profileName(item.author, profiles), item.text ?? ""),
    [openForward, profiles],
  );
  const forwardForeignMessage = useCallback(
    (message: RawMessage) =>
      openForward(
        message.userNick ?? message.userFullname ?? message.userid,
        displayMessageText(message),
      ),
    [openForward],
  );

  const openStrictMenu = useCallback((item: TimelineItem) => {
    setMenu({ kind: "strict", item });
  }, []);

  const openForeignMenu = useCallback((message: RawMessage) => {
    setMenu({ kind: "foreign", message });
  }, []);

  const discardStrictMessage = useCallback((clientMessageId: string) => {
    setDiscardClientMessageId(clientMessageId);
  }, []);

  const failedEvents = useMemo(
    () => failedNonMessageEvents(Object.values(timeline.pending)),
    [timeline.pending],
  );

  /** The emoji the signed-in user has active on the message of the open menu. */
  const menuReactions = useMemo(() => {
    if (menu === null) return NO_EMOJI;
    if (menu.kind === "foreign") {
      return (reactionsByMessage.get(menu.message.id) ?? NO_REACTIONS)
        .filter(({ mine }) => mine)
        .map(({ emoji }) => emoji);
    }
    if (timeline.projection === null) return NO_EMOJI;
    return reactionSummaries(
      timeline.projection,
      strictTarget(menu.item),
      currentUserId,
    )
      .filter(({ mine }) => mine)
      .map(({ emoji }) => emoji);
  }, [menu, reactionsByMessage, timeline.projection, currentUserId]);

  const discardFailedEvents = useCallback(() => {
    setDiscardFailedVisible(false);
    setError(undefined);
    void Promise.all(
      failedEvents.map((event) => discard(event.clientMessageId)),
    ).catch((caughtError) => {
      setError(describeSendError(caughtError));
    });
  }, [failedEvents, discard]);

  // `messages` is newest-first (for the inverted list); `pending` is oldest-first (the
  // repository's contract). Pending rows are always newer than any confirmed message, so they
  // go first in the combined, newest-first array — reversed, so the most recently typed
  // message renders closest to the input box at the bottom of the inverted list.
  const entries = useMemo<ListEntry[]>(() => {
    const combined: ListEntry[] =
      taggedIds !== null
        ? (taggedResult?.messages ?? []).map((message) => ({
            kind: "message",
            message,
          }))
        : [
            ...(activeTargetId === null ? [...pending] : [])
              .reverse()
              .map((row): ListEntry => ({ kind: "pending", row })),
            ...messages.map(
              (message): ListEntry => ({ kind: "message", message }),
            ),
          ];

    const withSeparators: ListEntry[] = [];

    combined.forEach((entry, index) => {
      const time = getTimestamp(entry);
      const olderEntry = combined[index + 1];
      const olderTime = getTimestamp(olderEntry);

      // Push the entry first, so that the day separator appears *after* the last message of the
      // previous day, and before the first message of the new day. (list is inverted, so the
      // "first" message is the newest one, at the bottom of the list.)
      withSeparators.push(entry);

      if (
        time !== undefined &&
        (olderTime === undefined ||
          new Date(time).toDateString() !== new Date(olderTime).toDateString())
      ) {
        withSeparators.push({
          kind: "day",
          text: new Date(time).toLocaleDateString(),
        });
      }
    });

    return withSeparators;
  }, [messages, pending, taggedIds, taggedResult, activeTargetId]);

  const renderItem = useCallback(
    ({ item, index }: { item: ListEntry; index: number }) => {
      const prev = entries[index + 1];
      const previousAuthor = getAuthorId(prev, currentUserId);
      const prevTime = getTimestamp(prev);
      const time = getTimestamp(item);

      if (item.kind === "day") {
        return <SystemMessageRow text={item.text} />;
      }

      const sameAuthor =
        (item.kind === "pending" ? currentUserId : item.message.userid) ===
        previousAuthor;
      const closeInTime =
        prevTime !== undefined &&
        time !== undefined &&
        time - prevTime < GROUP_GAP_MS;
      const isGroupStart = !(sameAuthor && closeInTime);

      const isNewest = index === 0; // the list is inverted, so index 0 is the newest message

      if (item.kind === "pending")
        return (
          <PendingRow
            row={item.row}
            isGroupStart={isGroupStart}
            isNewest={isNewest}
            isReadOnly={isReadOnly}
            onDiscard={(row) => setDiscardClientMessageId(row.clientMessageId)}
            onEdit={startPendingEdit}
          />
        );

      return (
        <MessageRow
          message={item.message}
          isOwn={item.message.userid === currentUserId}
          isGroupStart={isGroupStart}
          isNewest={isNewest}
          tags={tagsByMessage.get(item.message.id) ?? NO_TAGS}
          onOpenMenu={openForeignMenu}
          onEditTags={chatData.loading ? undefined : editForeignTags}
          reactions={reactionsByMessage.get(item.message.id) ?? NO_REACTIONS}
          onReact={reactToMessage}
          onReply={startReply}
          highlighted={item.message.id === activeTargetId}
          onForward={isReadOnly ? undefined : forwardForeignMessage}
        />
      );
    },
    [
      entries,
      currentUserId,
      tagsByMessage,
      reactionsByMessage,
      chatData.loading,
      activeTargetId,
      reactToMessage,
      startReply,
      isReadOnly,
      openForeignMenu,
      startPendingEdit,
      editForeignTags,
      forwardForeignMessage,
    ],
  );

  const editing = editTarget !== null;
  const canSaveEdit =
    editTarget !== null && isEditChange(editTarget.text, text) && !editSaving;
  const canSend =
    !isReadOnly && !upgrading && !editing && text.trim().length > 0 && !sending;
  const selectedText = selection
    ? text.slice(selection.start, selection.end).trim()
    : "";
  const displayName =
    chat === null
      ? "…"
      : (timeline.projection?.displayName ??
        chatDisplayName({
          chat,
          members,
          profiles,
          selfUserid: currentUserId,
        }));

  async function handleSend() {
    // A strict chat sends the quote as a structured `replyTo`; a foreign chat keeps the markdown
    // quote, because the server has no reply field there.
    const toSend = strict ? text : replyText(text, quote);
    setError(undefined);
    try {
      await send(
        toSend,
        strict && quote !== null && quote.target !== null
          ? { target: quote.target, quote: quote.text }
          : undefined,
      );
      setSelectedTag(null);
      setTargetId(null);
      setText("");
      setQuote((current) => (current === quote ? null : current));
      setSelection(undefined);
      setRestoredSelection(undefined);
    } catch (caughtError) {
      setError(describeSendError(caughtError));
    }
  }

  function handleFormat(format: MessageFormat) {
    if (!selection) return;
    const formatted = formatMessageSelection(text, selection, format);
    if (!formatted) return;

    inputRef.current?.focus();
    setText(formatted.text);
    setSelection(formatted.selection);
    setRestoredSelection(formatted.selection);
  }

  function updateSelection(range: MessageSelection) {
    setSelection(range.start === range.end ? undefined : range);
    setRestoredSelection(undefined);
  }

  function syncBrowserSelection() {
    const input = inputRef.current;
    // The browser's select event can omit a change from a range to a caret.
    if (
      input &&
      "selectionStart" in input &&
      "selectionEnd" in input &&
      typeof input.selectionStart === "number" &&
      typeof input.selectionEnd === "number"
    ) {
      updateSelection({ start: input.selectionStart, end: input.selectionEnd });
    }
  }

  async function handleDiscard() {
    if (discardClientMessageId === null) return;
    const clientMessageId = discardClientMessageId;
    setDiscardClientMessageId(null);
    setError(undefined);
    try {
      await discard(clientMessageId);
    } catch (caughtError) {
      setError(describeSendError(caughtError));
    }
  }

  async function handleLeave() {
    setLeaveVisible(false);
    setError(undefined);
    setLeaving(true);
    try {
      await syncRuntime.leaveChat(chatId);
      if (router.canGoBack()) {
        router.back();
      } else {
        router.push("/");
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof PendingOutboxError
          ? "Es warten noch Nachrichten oder Änderungen. Bitte erst senden oder verwerfen."
          : describeChatActionError(caughtError, "leave"),
      );
    } finally {
      setLeaving(false);
    }
  }

  const canLeave =
    chat !== null &&
    access === "active" &&
    chat.role !== "owner" &&
    chat.id !== 0;
  // Moderation is a client convention (ADR-008): the owner of a chat whose header says
  // `moderation: true` may delete foreign messages. The projector checks the same rule.
  const canModerate =
    chat !== null &&
    chat.role === "owner" &&
    strictInfoOf(chat)?.header.moderation === true;
  const canInvite =
    chat !== null &&
    access === "active" &&
    chat.role === "owner" &&
    !chat.directchat &&
    chat.id !== 0;

  return (
    <YStack flex={1} backgroundColor="background" pb={insets.bottom}>
      <Header
        title={displayName}
        avatar={{
          label: `Avatar für ${displayName}`,
          placeholder: displayName[0]?.toUpperCase() ?? "A",
        }}
        showBackButton={true}
        onTitlePress={
          chat !== null && chat.id !== 0
            ? () => openChatInfo(chat.id)
            : undefined
        }
        titleLabel="Chat-Infos öffnen"
        action={
          canInvite || canLeave || isLabMainChat ? (
            <XStack items="center" gap={Spacing.one}>
              {isLabMainChat && labCourse !== null && (
                <Button
                  variant="quiet"
                  color="text"
                  aria-label="Laborgruppen öffnen"
                  onPress={() =>
                    router.push({
                      pathname: "/courses/[kind]",
                      params: { kind: "labor", program: labCourse.studyProgram, module: labCourse.module },
                    })
                  }
                >
                  Laborgruppen
                </Button>
              )}
              {canInvite && (
                <Button
                  variant="quiet"
                  aria-label="Person einladen"
                  onPress={() =>
                    router.push({
                      pathname: "/invite/[chatId]",
                      params: { chatId: String(chat.id) },
                    })
                  }
                >
                  <UserPlus color="text" />
                </Button>
              )}
              {canLeave && (
                <Button
                  variant="quiet"
                  color="text"
                  disabled={leaving}
                  onPress={() => setLeaveVisible(true)}
                >
                  Verlassen
                </Button>
              )}
            </XStack>
          ) : undefined
        }
      />
      <YStack px={Spacing.three} flex={1}>
        <MessageSearchInput
          value={searchQuery}
          onChange={(value) => {
            setSearchQuery(value);
            setSearchIndex(0);
          }}
          chatOnly
        />
        {isStudyRoom && !searching && (
          <QuestionPin
            questions={studyQuestions}
            profiles={profiles}
            onOpen={setTargetId}
          />
        )}
        {searching && (
          <ChatSearchNavigation
            count={searchCount}
            index={activeIndex}
            error={searchResult?.error}
            onNavigate={setSearchIndex}
          />
        )}
        {!searching && !strict && chatTags.length > 0 && (
          <MessageTagFilter
            tags={chatTags}
            selected={activeTag}
            onSelect={(tag) => {
              setTargetId(null);
              setSelectedTag(tag);
            }}
          />
        )}
        {!searching && strict && strictTags.length > 0 && (
          <MessageTagFilter
            tags={strictTags}
            selected={activeStrictTag}
            onSelect={(tag) => {
              setTargetId(null);
              setSelectedTag(tag);
            }}
          />
        )}
        {!strict && chatData.error && (
          <Text color="error" px={Spacing.three}>
            Tags und Reaktionen konnten nicht geladen werden.
          </Text>
        )}
        {reactionError && (
          <Text color="error" px={Spacing.three}>
            {reactionError}
          </Text>
        )}
        {!searching && targetId !== null && !strict && (
          <YStack px={Spacing.three} pb={Spacing.two} gap={Spacing.one}>
            <Button
              size="sm"
              self="flex-start"
              onPress={() => setTargetId(null)}
            >
              Zu den neuesten Nachrichten
            </Button>
            {!loading && !messages.some(({ id }) => id === targetId) && (
              <Text color="textSecondary">
                Diese Nachricht ist lokal nicht verfügbar.
              </Text>
            )}
          </YStack>
        )}
        <YStack flex={1} position="relative" overflow="hidden">
          {background && (
            <YStack
              position="absolute"
              t={0}
              r={0}
              b={0}
              l={0}
              z={0}
              pointerEvents="none"
            >
              <Image
                source={{ uri: background.source }}
                style={chatBackgroundStyle}
                resizeMode="cover"
              />
            </YStack>
          )}
          <YStack flex={1} position="relative" z={1}>
            {strict ? (
              <StrictTimeline
                projection={timeline.projection}
                times={timeline.times}
                selfUserid={currentUserId}
                profiles={profiles}
                loading={timeline.loading}
                error={timeline.error}
                highlightedId={activeTargetId}
                pending={timeline.pending}
                readOnly={isReadOnly}
                ownerUserid={chat?.ownerUserid ?? null}
                canModerate={canModerate}
                tagFilter={activeStrictTag}
                onReact={reactToStrictMessage}
                onEditTags={editStrictTags}
                onReply={startStrictReply}
                onOpenMenu={openStrictMenu}
                onDiscard={discardStrictMessage}
                onEdit={startStrictEdit}
                onDelete={startStrictDelete}
                questions={timelineQuestions}
                onForward={forwardStrictItem}
              />
            ) : chatLoading || (chat === null && timeline.loading) ? (
              <YStack flex={1} items="center" justify="center">
                <Spinner size="large" color="accent" />
              </YStack>
            ) : (taggedIds !== null ? !taggedResult : loading) ? (
              <YStack flex={1} items="center" justify="center">
                <Spinner size="large" color="accent" />
              </YStack>
            ) : entries.length === 0 ? (
              <YStack flex={1} items="center" justify="center">
                <Text color="textSecondary">Keine Nachrichten</Text>
              </YStack>
            ) : (
              <FlatList
                key={activeTargetId ?? "latest"}
                data={entries}
                keyExtractor={(entry) =>
                  entry.kind === "day"
                    ? `day-${entry.text}`
                    : entry.kind === "message"
                      ? `m-${entry.message.id}`
                      : `p-${entry.row.clientMessageId}`
                }
                renderItem={renderItem}
                ListEmptyComponent={
                  taggedIds === null ? undefined : (
                    <Text
                      color={taggedResult?.error ? "error" : "textSecondary"}
                      px={Spacing.three}
                      py={Spacing.two}
                    >
                      {taggedResult?.error
                        ? "Markierte Nachrichten konnten nicht geladen werden."
                        : "Keine gespeicherten Nachrichten mit diesem Tag."}
                    </Text>
                  )
                }
                inverted
                // `entries` is newest-first; `inverted` renders index 0 at the bottom (newest), so the
                // list's "end" (its last data item) is the oldest loaded message, rendered at the top —
                // exactly where more history should be fetched from.
                onEndReached={() => {
                  if (taggedIds === null) void loadOlder();
                }}
                onEndReachedThreshold={0.5}
              />
            )}
          </YStack>
        </YStack>
        {strict && failedEvents.length > 0 && (
          <XStack
            gap={Spacing.two}
            items="center"
            px={Spacing.three}
            py={Spacing.two}
            backgroundColor="errorBackground"
          >
            <Text color="errorText" flex={1} fontSize={12}>
              Einige Änderungen konnten nicht gesendet werden (
              {describeOutboxError(failedEvents[0].lastError)}).
            </Text>
            <Button
              size="sm"
              backgroundColor="error"
              color="errorText"
              onPress={() => setDiscardFailedVisible(true)}
            >
              Verwerfen
            </Button>
          </XStack>
        )}
      </YStack>
      {readOnlyNotice !== null ? (
        <Text color="textSecondary" px={Spacing.three} py={Spacing.three}>
          {readOnlyNotice}
        </Text>
      ) : (
        !searching && (
          <KeyboardAvoidingView behavior="padding">
            {strict && editingTarget !== null && (
              <MessageTagEditor
                key={editingTarget.target}
                initialTags={editingTarget.currentDisplays}
                availableTags={strictTags}
                onCancel={() => setEditingTarget(null)}
                onSave={async (tags) => {
                  await chatWriter.setTags(
                    chatId,
                    editingTarget.target,
                    tags,
                    editingTarget.currentDisplays,
                  );
                  setEditingTarget((current) =>
                    current?.target === editingTarget.target ? null : current,
                  );
                }}
              />
            )}
            {!strict && editingMessageId !== null && (
              <MessageTagEditor
                key={editingMessageId}
                initialTags={tagsByMessage.get(editingMessageId) ?? NO_TAGS}
                availableTags={chatTags}
                onCancel={() => setEditingMessageId(null)}
                onSave={async (tags) => {
                  await localData.setMessageTags(
                    chatId,
                    legacyReference(editingMessageId),
                    tags,
                  );
                  setEditingMessageId((current) =>
                    current === editingMessageId ? null : current,
                  );
                }}
              />
            )}
            <YStack
              display={
                (strict ? editingTarget === null : editingMessageId === null)
                  ? "flex"
                  : "none"
              }
              gap={Spacing.one}
              px={Spacing.three}
              py={Spacing.three}
            >
              {quote && (
                <XStack
                  items="center"
                  gap={Spacing.two}
                  backgroundColor="backgroundElement"
                  borderLeftWidth={2}
                  borderLeftColor="accent"
                  px={Spacing.two}
                  py={Spacing.one}
                >
                  <YStack flex={1} minW={0}>
                    <Text color="text" fontWeight="700">
                      Antwort an {quote.author}
                    </Text>
                    <Text color="textSecondary" numberOfLines={2}>
                      {quote.text}
                    </Text>
                  </YStack>
                  <Button
                    size="sm"
                    variant="quiet"
                    aria-label="Zitat entfernen"
                    onPress={() => setQuote(null)}
                  >
                    ×
                  </Button>
                </XStack>
              )}
              {editTarget !== null && (
                <EditMessageBanner
                  originalText={editTarget.text}
                  error={editError}
                  saving={editSaving}
                  onRetry={() => void handleSaveEdit()}
                  onCancel={cancelEdit}
                />
              )}
              <XStack gap={Spacing.two} items="flex-end">
                <TextArea
                  ref={inputRef}
                  flex={1}
                  value={text}
                  onChangeText={(value) => {
                    setText(value);
                    setSelection(undefined);
                    setRestoredSelection(undefined);
                  }}
                  selection={restoredSelection}
                  onSelectionChange={({ nativeEvent }) =>
                    updateSelection(nativeEvent.selection)
                  }
                  onKeyUp={syncBrowserSelection}
                  onClick={syncBrowserSelection}
                  placeholder="Nachricht…"
                  fontSize={font(16)}
                  maxLength={strict ? STRICT_MAX_MESSAGE_LENGTH : undefined}
                  disabled={upgrading}
                  borderColor="backgroundSelected"
                  color="text"
                  backgroundColor="backgroundElement"
                  placeholderTextColor="textSecondary"
                  h={inputHeight}
                  minH={Spacing.inputHeight}
                  maxH={Spacing.maxNewMessageHeight}
                  px={Spacing.three}
                  py={Spacing.two}
                  textAlignVertical="center"
                  onKeyDown={(e) => {
                    const { key, shiftKey, isComposing } = e.nativeEvent as {
                      key: string;
                      shiftKey?: boolean;
                      isComposing?: boolean;
                    };
                    if (isComposing) return;
                    if (isWeb && key === "Enter" && !shiftKey) {
                      if ("preventDefault" in e) e.preventDefault();
                      if (editing) {
                        if (canSaveEdit) void handleSaveEdit();
                      } else if (canSend) void handleSend();
                    }
                  }}
                  onContentSizeChange={(e) =>
                    setInputHeight(
                      Math.min(
                        Spacing.maxNewMessageHeight,
                        Math.max(
                          Spacing.inputHeight,
                          e.nativeEvent.contentSize.height,
                        ),
                      ),
                    )
                  }
                />
                <Button
                  disabled={editing ? !canSaveEdit : !canSend}
                  onPress={() =>
                    void (editing ? handleSaveEdit() : handleSend())
                  }
                  circular
                  size="lg"
                  mb={2}
                  backgroundColor={
                    (editing ? canSaveEdit : canSend)
                      ? "accent"
                      : "backgroundSelected"
                  }
                >
                  {sending || editSaving ? (
                    <Spinner color="text" />
                  ) : (
                    <SendHorizontal color="text" />
                  )}
                </Button>
              </XStack>

              {!!selectedText && (
                <XStack
                  role="group"
                  aria-label="Text formatieren"
                  gap={Spacing.two}
                >
                  <Button
                    size="sm"
                    onMouseDown={(event) => event.preventDefault()}
                    onPress={() => handleFormat("bold")}
                  >
                    <Text color="text" fontWeight="700">
                      Fett
                    </Text>
                  </Button>
                  <Button
                    size="sm"
                    onMouseDown={(event) => event.preventDefault()}
                    onPress={() => handleFormat("italic")}
                  >
                    <Text color="text" fontStyle="italic">
                      Kursiv
                    </Text>
                  </Button>
                  {!selectedText.includes("\n") && (
                    <Button
                      size="sm"
                      onMouseDown={(event) => event.preventDefault()}
                      onPress={() => handleFormat("code")}
                    >
                      <Text color="text" fontFamily="mono">
                        Code
                      </Text>
                    </Button>
                  )}
                </XStack>
              )}

              {!!error && <Text color="error">{error}</Text>}
              {upgrading && (
                <Text color="textSecondary">Wird umgewandelt…</Text>
              )}
            </YStack>
          </KeyboardAvoidingView>
        )
      )}
      <ConfirmDialog
        visible={menu !== null}
        title="Nachrichtenoptionen"
        message={
          menu?.kind === "strict"
            ? "Sichtbar für alle Mitglieder dieses Chats, nicht abgesichert."
            : "Reaktionen bleiben auf diesem Gerät."
        }
        confirmLabel="Tags bearbeiten"
        cancelLabel="Schließen"
        destructive={false}
        onConfirm={() => {
          if (menu?.kind === "foreign") editForeignTags(menu.message.id);
          if (menu?.kind === "strict") {
            editStrictTags(
              strictTarget(menu.item),
              timeline.projection === null
                ? NO_TAGS
                : tagDisplays(timeline.projection, strictTarget(menu.item)),
            );
          }
          setMenu(null);
        }}
        onCancel={() => setMenu(null)}
      >
        <MessageReactionPicker
          selected={menuReactions}
          onSelect={(emoji) => {
            if (menu?.kind === "foreign")
              reactToMessage(menu.message.id, emoji);
            if (menu?.kind === "strict") {
              reactToStrictMessage(
                strictTarget(menu.item),
                emoji,
                menuReactions.includes(emoji),
              );
            }
            setMenu(null);
          }}
        />
        <Button
          size="sm"
          variant="quiet"
          onPress={() => {
            if (menu?.kind === "foreign") startReply(menu.message);
            if (menu?.kind === "strict") startStrictReply(menu.item);
            setMenu(null);
          }}
        >
          Antworten
        </Button>
        {!isReadOnly &&
          (menu?.kind === "strict"
            ? canForwardText(menu.item.text, menu.item.deleted === true)
            : menu?.kind === "foreign" &&
              canForwardText(displayMessageText(menu.message))) && (
            <Button
              size="sm"
              variant="quiet"
              onPress={() => {
                if (menu?.kind === "strict") forwardStrictItem(menu.item);
                if (menu?.kind === "foreign")
                  forwardForeignMessage(menu.message);
                setMenu(null);
              }}
            >
              Weiterleiten
            </Button>
          )}
        {/* The native options menu has no own component, so the edit and delete entries live
            here. The web popover renders the same two entries itself. */}
        {menu?.kind === "strict" &&
          canEditStrictItem(
            menu.item,
            currentUserId,
            timeline.pending[menu.item.serverId],
          ) && (
            <Button
              size="sm"
              variant="quiet"
              onPress={() => {
                startStrictEdit(menu.item);
                setMenu(null);
              }}
            >
              Nachricht bearbeiten
            </Button>
          )}
        {menu?.kind === "strict" &&
          canDeleteStrictItem(
            menu.item,
            {
              selfUserid: currentUserId,
              ownerUserid: chat?.ownerUserid ?? null,
              moderation: canModerate,
            },
            timeline.pending[menu.item.serverId],
          ) && (
            <Button
              size="sm"
              variant="quiet"
              color="error"
              onPress={() => {
                startStrictDelete(menu.item);
                setMenu(null);
              }}
            >
              Nachricht löschen
            </Button>
          )}
        {menu?.kind === "strict" &&
          isStudyRoom &&
          !isReadOnly &&
          canMarkQuestion(menu.item) && (
            <Button
              size="sm"
              variant="quiet"
              onPress={() => {
                toggleQuestion(menu.item);
                setMenu(null);
              }}
            >
              {questionsByTarget.has(strictTarget(menu.item))
                ? "Frage zurücknehmen"
                : "Als Frage markieren"}
            </Button>
          )}
      </ConfirmDialog>
      <ConfirmDialog
        visible={deleteTarget !== null}
        title="Nachricht löschen"
        message={
          deleteTarget?.kind === "pending"
            ? "Diese Nachricht wird aus der Warteschlange entfernt und nicht gesendet."
            : deleteTarget?.moderation === true
              ? "Du löschst die Nachricht eines anderen Mitglieds (Moderation). Die Nachricht wird in dieser App ausgeblendet. Das ist nicht abgesichert: Auf dem Server bleibt der Text lesbar, Fremd-Clients zeigen sie weiter."
              : "Die Nachricht wird in dieser App ausgeblendet. Das ist nicht abgesichert: Auf dem Server bleibt der Text lesbar, Fremd-Clients zeigen sie weiter."
        }
        confirmLabel="Löschen"
        destructive
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
      {!!deleteError && (
        <XStack
          gap={Spacing.two}
          items="center"
          px={Spacing.three}
          py={Spacing.two}
          backgroundColor="errorBackground"
        >
          <Text color="errorText" flex={1} fontSize={12}>
            {deleteError}
          </Text>
          <Button
            size="sm"
            backgroundColor="error"
            color="errorText"
            disabled={deleting}
            onPress={retryDelete}
          >
            Erneut versuchen
          </Button>
        </XStack>
      )}
      <ConfirmDialog
        visible={discardClientMessageId !== null}
        title="Nachricht verwerfen"
        message="Diese Nachricht wird aus der Warteschlange entfernt."
        confirmLabel="Verwerfen"
        destructive
        onConfirm={() => void handleDiscard()}
        onCancel={() => setDiscardClientMessageId(null)}
      />
      <ConfirmDialog
        visible={discardFailedVisible}
        title="Änderungen verwerfen"
        message="Diese Änderungen werden aus der Warteschlange entfernt."
        confirmLabel="Verwerfen"
        destructive
        onConfirm={discardFailedEvents}
        onCancel={() => setDiscardFailedVisible(false)}
      />
      <ConfirmDialog
        visible={leaveVisible}
        title="Chat verlassen"
        message="Du kannst den Verlauf danach nur noch lesen."
        confirmLabel="Verlassen"
        destructive
        onConfirm={() => void handleLeave()}
        onCancel={() => setLeaveVisible(false)}
      />
    </YStack>
  );
}
