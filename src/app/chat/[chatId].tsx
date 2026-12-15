// src_app_chat_[chatId].tsx
import { Button, TextArea } from "@/components/controls";
import type { TamaguiElement } from "@tamagui/web";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, KeyboardAvoidingView, type ImageStyle } from "react-native";
import { isWeb, Popover, ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import { openChatInfo } from "@/components/chat-row-actions";
import ConfirmDialog from "@/components/confirm-dialog";
import EditMessageBanner from "@/components/edit-message-banner";
import ForumVoteButton from "@/components/forum-vote-button";
import Header from "@/components/header";
import { SaveMessageAttachment } from "@/components/message-attachment";
import { Mic, Plus, SendHorizontal, Square, UserPlus } from "@/components/icons";
import LocationPicker from "@/components/location-picker";
import PermissionDialog from "@/components/permission-dialog";
import LocationPreview from "@/components/location-preview";
import MessageReactionPicker from "@/components/message-reaction-picker";
import { ChatSearchNavigation, MessageSearchInput } from "@/components/message-search";
import { MessageTagEditor, MessageTagFilter } from "@/components/message-tag-controls";
import QuestionPin from "@/components/question-pin";
import ReminderPin from "@/components/reminder-pin";
import StrictTimeline from "@/components/strict-timeline";
import { Spacing } from "@/config/layout";
import type { AttachmentKind, TimelineItem } from "@/envelope";
import { useAppearance } from "@/hooks/use-appearance";
import { useChat } from "@/hooks/use-chat";
import { useChatDraft } from "@/hooks/use-chat-draft";
import { useChatMembers } from "@/hooks/use-chat-members";
import { useChatTimeline } from "@/hooks/use-chat-timeline";
import { useMessageDelete } from "@/hooks/use-message-delete";
import { useMessageEdit } from "@/hooks/use-message-edit";
import { useMessageSearch } from "@/hooks/use-message-search";
import { useNow } from "@/hooks/use-now";
import { useOutbox } from "@/hooks/use-outbox";
import { useVoiceDraft } from "@/hooks/use-voice-draft";
import { usePermissionGate } from "@/hooks/use-app-permissions";
import { deniedMessage, type PermissionArea } from "@/utils/app-permissions";
import { useProfileAvatarImages } from "@/hooks/use-profile-avatar-images";
import { useProfileImages } from "@/hooks/use-profile-images";
import { useGroupChatImage } from "@/hooks/use-group-chat-image";
import { useProfiles } from "@/hooks/use-profiles";
import { PendingOutboxError } from "@/messaging/errors";
import { isPrivateChat, setForwardSource } from "@/messaging/forward-message";
import type { DraftAttachments } from "@/messaging/messageAttachments";
import { lastVisibleMessage } from "@/messaging/strictChat";
import { chatWriter, syncRuntime } from "@/messaging/runtime";
import { useSession } from "@/session/useSession";
import { chatAccess } from "@/utils/chat-access";
import { chatDisplayName, describeChatActionError, directChatPeerHash } from "@/utils/chat-actions";
import { chatHeader, chatKind, chatTitle } from "@/utils/chat-header";
import {
  formatMessageSelection,
  type MessageFormat,
  type MessageSelection,
} from "@/utils/format-message-selection";
import { canForwardText } from "@/utils/forward-text";
import { forumPostBody, forumPostComments } from "@/utils/forum";
import { getMessageCoordinates } from "@/utils/message-location";
import { LOCATION_LINK_LABEL, locationLink, type MapCoordinates } from "@/utils/location-link";
import { voiceFormat } from "@/utils/message-voice-format";
import {
  canDeleteStrictItem,
  canEditStrictItem,
  deleteTargetOf,
  editTargetOf,
  isEditChange,
  type EditTarget,
} from "@/utils/message-actions";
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
import { parseCourseChatName } from "@/utils/course-chat-name";
import {
  firstUnreadMessageServerId,
  READ_MARKER_DEBOUNCE_MS,
} from "@/utils/read-marker";
import {
  questionSummaries,
  type QuestionSummary,
} from "@/utils/study-room-questions";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { pickMessageFile } from "@/utils/message-file";
import { pickMessagePhoto } from "@/utils/message-photo";

/** Maximum length of one message text (envelope spec section 4). */
const MAX_MESSAGE_LENGTH = 8000;
const NO_TAGS: string[] = [];
const NO_EMOJI: string[] = [];

/** The reply draft of the composer; `target` is the envelope reference of the quoted message. */
type ReplyDraft = { author: string; text: string; target: string };

/** The message whose tags the tag editor is editing. */
type TagTarget = { target: string; currentDisplays: string[] };

const chatBackgroundStyle: ImageStyle = { width: "100%", height: "100%" };
const draftPhotoPreviewStyle: ImageStyle = { width: Spacing.thirteen, height: Spacing.ten };

export default function ChatScreen() {
  const { chatId: chatIdParam, messageId, forumId } = useLocalSearchParams<{
    chatId: string;
    messageId?: string;
    forumId?: string;
  }>();
  const chatId = Number(chatIdParam);
  const target = Number(messageId);
  const initialTargetId = Number.isSafeInteger(target) && target > 0 ? target : null;
  const session = useSession();
  if (session.status !== "signed_in") return null;
  return (
    <ChatContent
      key={`${session.account.id}:${chatId}:${initialTargetId ?? "latest"}`}
      chatId={chatId}
      accountId={session.account.id}
      currentUserId={session.account.userid}
      initialTargetId={initialTargetId}
      forumId={Number(forumId) || 0}
    />
  );
}

function ChatContent({
  chatId,
  accountId,
  currentUserId,
  initialTargetId,
  forumId,
}: Readonly<{
  chatId: number;
  accountId: string;
  currentUserId: string;
  initialTargetId: number | null;
  forumId: number;
}>) {
  const { chat, loading: chatLoading } = useChat(chatId);
  const { chat: forum } = useChat(forumId);
  const isForumPost = chat !== null && chatKind(chat) === "forum-post";
  const [joiningPost, setJoiningPost] = useState(false);
  const [joinPostError, setJoinPostError] = useState<string>();
  const attemptedPostJoin = useRef(false);
  const groupImage = useGroupChatImage(chat);
  const { background } = useProfileImages(accountId);
  const { font } = useAppearance();
  const access = chat === null ? null : chatAccess(chat);
  const isReadOnly = (access !== null && access !== "active") ||
    (isForumPost && (joiningPost || !!joinPostError));
  const readOnlyNotice =
    access === "deleted"
      ? "Dieser Chat wurde gelöscht. Der Verlauf bleibt lesbar."
      : isForumPost && joiningPost
        ? "Beitrag wird beigetreten …"
        : isForumPost && !!joinPostError
          ? "Der Beitritt zum Beitrag konnte nicht abgeschlossen werden."
        : isForumPost && chat !== null && !chat.joined
          ? "Beitritt zum Beitrag erforderlich."
          : access === "removed"
      ? "Du bist nicht mehr Mitglied dieses Chats. Der Verlauf bleibt lesbar."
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
  const activeIndex = Math.min(searchIndex, Math.max(0, (searchCount ?? 0) - 1));
  const activeTargetId =
    (searching ? searchResult?.hits[activeIndex]?.message.id : undefined) ?? targetId;
  const outbox = useOutbox(chatId);
  const timeline = useChatTimeline(chatId, currentUserId, outbox.pending);
  const { discard } = outbox;
  const postBody = useMemo(() => {
    if (!isForumPost || !timeline.projection) return undefined;
    return forumPostBody(timeline.projection, chat?.ownerUserid ?? null);
  }, [chat, isForumPost, timeline.projection]);
  const displayedProjection = useMemo(() => {
    if (!isForumPost || !timeline.projection) return timeline.projection;
    return {
      ...timeline.projection,
      timeline: forumPostComments(timeline.projection, postBody?.serverId),
    };
  }, [isForumPost, postBody, timeline.projection]);

  const joinPost = useCallback(async () => {
    setJoiningPost(true);
    setJoinPostError(undefined);
    try {
      await syncRuntime.joinForumPost(chatId);
    } catch (caught) {
      setJoinPostError(describeChatActionError(caught, "join"));
    } finally {
      setJoiningPost(false);
    }
  }, [chatId]);

  useEffect(() => {
    if (!isForumPost || chat === null || chat.joined || chat.missingSince !== null ||
        chat.goneAt !== null || attemptedPostJoin.current) return;
    attemptedPostJoin.current = true;
    void joinPost();
  }, [chat, isForumPost, joinPost]);

  useFocusEffect(useCallback(() => {
    syncRuntime.setOpenChatId(chatId);
    void syncRuntime.pollNow(chatId);
    return () => syncRuntime.setOpenChatId(null);
  }, [chatId]));

  // ADR-009: questions and upvotes only in study rooms (header kind, ADR-011).
  const isStudyRoom = chat !== null && chatKind(chat) === "study-room";
  // ADR-011: the main lab chat of a module links to its lab groups.
  const labCourse = chat !== null ? parseCourseChatName(chatTitle(chat)) : null;
  const isLabMainChat = labCourse?.kind === "labor" && labCourse.group === null;
  // ADR-013: lab chats (main chat and lab groups) pin their next deadline.
  const isLabChat = labCourse?.kind === "labor";
  const nowMs = useNow(60_000);
  const [editText, setEditText] = useState("");
  const {
    draft,
    error: draftError,
    saveDraft,
    clearDraft,
  } = useChatDraft(chatId);
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<DraftAttachments>({});
  const [location, setLocation] = useState<MapCoordinates>();
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [pickingAttachment, setPickingAttachment] = useState<AttachmentKind | "location">();
  const sendLock = useRef(false);
  const inputRef = useRef<TamaguiElement>(null);
  const [selection, setSelection] = useState<MessageSelection>();
  const [restoredSelection, setRestoredSelection] = useState<MessageSelection>();
  const [inputHeight, setInputHeight] = useState(44);
  const [discardClientMessageId, setDiscardClientMessageId] = useState<string | null>(null);
  const [reactionError, setReactionError] = useState<string>();
  const [error, setError] = useState<string>();
  const readMarkerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasLoadedProjection = useRef(false);
  const hasCapturedUnreadBoundary = useRef(false);
  const previousLatestMessageId = useRef<string | null>(null);
  const [unreadBoundaryServerId, setUnreadBoundaryServerId] = useState<number | null>(null);
  const [requestedReadTarget, setRequestedReadTarget] = useState<string | null>(null);
  const [quote, setQuote] = useState<ReplyDraft | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<TagTarget | null>(null);
  const [menu, setMenu] = useState<TimelineItem | null>(null);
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
  const text = editTarget === null ? draft : editText;
  const updateText = useCallback(
    (value: string) => {
      if (editTarget === null) saveDraft(value);
      else setEditText(value);
    },
    [editTarget, saveDraft],
  );

  const { profiles } = useProfiles();
  const { members } = useChatMembers(chatId);
  const memberUserids = useMemo(() => members.map(({ userid }) => userid), [members]);
  const {
    images: profileAvatarImages,
    error: profileAvatarError,
  } = useProfileAvatarImages(memberUserids);
  const directPeerUserid = chat?.directchat
    ? members.find((member) => member.userid.toLowerCase() !== currentUserId.toLowerCase())?.userid
    : undefined;
  const insets = useSafeAreaInsets();
  const ownerUserid = chat?.ownerUserid ?? null;
  const currentMemberIds = useMemo(() => {
    if (timeline.loading || timeline.error) return [];
    const ids = new Set<string>();
    if (ownerUserid) ids.add(ownerUserid.toLowerCase());
    for (const member of timeline.members) {
      if (member.role === "owner" || member.role === "member") {
        ids.add(member.userid.toLowerCase());
      }
    }
    return [...ids];
  }, [ownerUserid, timeline.error, timeline.loading, timeline.members]);

  useEffect(() => {
    if (
      hasCapturedUnreadBoundary.current ||
      chat === null ||
      isReadOnly ||
      timeline.loading ||
      timeline.error ||
      timeline.projection === null
    ) return;
    hasCapturedUnreadBoundary.current = true;
    setUnreadBoundaryServerId(
      firstUnreadMessageServerId(timeline.projection, currentUserId),
    );
  }, [
    chat,
    currentUserId,
    isReadOnly,
    timeline.error,
    timeline.loading,
    timeline.projection,
  ]);

  const sendReadMarker = useCallback((target: string) => {
    if (requestedReadTarget === target) return;
    setRequestedReadTarget(target);
    void chatWriter.markRead(chatId, target).catch((caughtError: unknown) => {
      setRequestedReadTarget((current) => current === target ? null : current);
      setError(describeSendError(caughtError));
    });
  }, [chatId, requestedReadTarget]);

  useEffect(() => {
    if (chat === null || isReadOnly) {
      if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
      readMarkerTimer.current = null;
      return;
    }
    if (timeline.loading || timeline.error || timeline.projection === null) return;

    const firstProjection = !hasLoadedProjection.current;
    hasLoadedProjection.current = true;
    const latest = lastVisibleMessage(timeline.projection);
    const latestEventId = latest === null ? null : latest.eventId;
    const latestChanged = latestEventId !== previousLatestMessageId.current;
    previousLatestMessageId.current = latestEventId;

    if (latest === null || latestEventId === null) {
      if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
      readMarkerTimer.current = null;
      return;
    }

    const selfReadThrough = timeline.projection.readMarkers[currentUserId.toLowerCase()] ?? 0;
    if (selfReadThrough >= latest.serverId) {
      if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
      readMarkerTimer.current = null;
      return;
    }

    if (firstProjection) {
      if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
      readMarkerTimer.current = null;
      sendReadMarker(latestEventId);
      return;
    }

    if (latestChanged || (
      readMarkerTimer.current === null &&
      requestedReadTarget !== latestEventId
    )) {
      if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
      readMarkerTimer.current = setTimeout(() => {
        readMarkerTimer.current = null;
        sendReadMarker(latestEventId);
      }, READ_MARKER_DEBOUNCE_MS);
    }
  }, [
    chat,
    currentUserId,
    isReadOnly,
    requestedReadTarget,
    sendReadMarker,
    timeline.error,
    timeline.loading,
    timeline.projection,
  ]);

  useEffect(() => () => {
    if (readMarkerTimer.current !== null) clearTimeout(readMarkerTimer.current);
  }, []);

  const header = chat === null ? null : chatHeader(chat);
  const strictTags = useMemo(
    () => (timeline.projection === null ? [] : projectionTagList(timeline.projection)),
    [timeline.projection],
  );
  // A tag that no longer exists (its last message lost it) falls back to "Alle Nachrichten".
  const activeTag =
    selectedTag !== null && strictTags.includes(selectedTag) ? selectedTag : null;

  /** Leaves edit mode and returns to the persisted composer draft. */
  const cancelEdit = useCallback(() => {
    // Called from reply and tag editing too, so it must not touch the composer outside edit mode.
    if (editTarget === null) return;
    cancelEditMode();
    setSelection(undefined);
    setRestoredSelection(undefined);
  }, [cancelEditMode, editTarget]);

  /** Opens edit mode for a sent message or an unsent outbox row (ADR-008). */
  const startEdit = useCallback(
    (next: EditTarget) => {
      beginEdit(next);
      setEditingTarget(null);
      setEditText(next.text);
      setSelection(undefined);
      setRestoredSelection(undefined);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [beginEdit],
  );

  const startEditItem = useCallback(
    (item: TimelineItem) => startEdit(editTargetOf(item, timeline.pending[item.serverId])),
    [startEdit, timeline.pending],
  );

  const startDeleteItem = useCallback(
    (item: TimelineItem) => {
      requestDelete(deleteTargetOf(item, timeline.pending[item.serverId], currentUserId));
    },
    [requestDelete, timeline.pending, currentUserId],
  );

  /** Saves the edit instead of sending. The draft of the composer comes back afterwards. */
  async function handleSaveEdit() {
    if (editTarget === null) return;
    const saved = await saveEdit(text);
    if (!saved) return;
    setSelection(undefined);
    setRestoredSelection(undefined);
  }

  const startReply = useCallback(
    (item: TimelineItem) => {
      setQuote(strictReplyPreview(item, profiles, currentUserId));
      setEditingTarget(null);
      cancelEdit();
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [profiles, currentUserId, cancelEdit],
  );

  const reactToMessage = useCallback(
    (target: string, emoji: string, currentlyActive: boolean) => {
      setReactionError(undefined);
      void chatWriter.toggleReaction(chatId, target, emoji, currentlyActive).catch(() => {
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
    () => new Map(studyQuestions.map((question) => [question.target, question])),
    [studyQuestions],
  );
  const toggleVote = useCallback(
    (question: QuestionSummary) => {
      setReactionError(undefined);
      void chatWriter.setVote(chatId, question.target, !question.votedBySelf).catch(() => {
        setReactionError("Stimme konnte nicht gespeichert werden.");
      });
    },
    [chatId],
  );
  const toggleForumVote = useCallback((target: string, value: 1 | -1, active: boolean) => {
    setReactionError(undefined);
    void chatWriter.setVote(chatId, target, active, value).catch((caught: unknown) => {
      setReactionError(describeSendError(caught));
    });
  }, [chatId]);
  const toggleQuestion = useCallback(
    (item: TimelineItem) => {
      setReactionError(undefined);
      const target = strictTarget(item);
      void chatWriter.setQuestion(chatId, target, !questionsByTarget.has(target)).catch(() => {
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
    [isStudyRoom, questionsByTarget, toggleVote, toggleQuestion, canMarkQuestion],
  );

  const editTags = useCallback(
    (target: string, currentDisplays: string[]) => {
      setEditingTarget({ target, currentDisplays });
      cancelEdit();
    },
    [cancelEdit],
  );

  /** ADR-010: remembers the message and opens "Weiterleiten an …". */
  const forwardItem = useCallback(
    (item: TimelineItem) => {
      if (chat === null) return;
      setForwardSource({
        sourceChatId: chatId,
        sourceIsPrivate: isPrivateChat(chat),
        author: profileName(item.author, profiles),
        text: item.text ?? "",
      });
      router.push("/forward");
    },
    [chat, chatId, profiles],
  );

  const failedEvents = useMemo(
    () => failedNonMessageEvents(Object.values(timeline.pending)),
    [timeline.pending],
  );

  /** The emoji the signed-in user has active on the message of the open menu. */
  const menuReactions = useMemo(() => {
    if (menu === null || timeline.projection === null) return NO_EMOJI;
    return reactionSummaries(timeline.projection, strictTarget(menu), currentUserId)
      .filter(({ mine }) => mine)
      .map(({ emoji }) => emoji);
  }, [menu, timeline.projection, currentUserId]);

  const discardFailedEvents = useCallback(() => {
    setDiscardFailedVisible(false);
    setError(undefined);
    void Promise.all(failedEvents.map((event) => discard(event.clientMessageId))).catch(
      (caughtError) => {
        setError(describeSendError(caughtError));
      },
    );
  }, [failedEvents, discard]);

  const editing = editTarget !== null;
  const voice = useVoiceDraft(!isReadOnly && !editing, (file) => {
    setAttachments((current) => ({ ...current, file }));
  }, setError);
  const preparingAttachment = !!pickingAttachment || voice.status !== "idle";
  const permissionGate = usePermissionGate();

  /** In-app permission first (Profil → Berechtigungen); false when refused or cancelled. */
  async function allowed(area: PermissionArea): Promise<boolean> {
    const result = await permissionGate.request(area);
    if (result === "denied") setError(deniedMessage(area));
    return result === "allowed";
  }

  async function startVoice() {
    setError(undefined);
    if (await allowed("microphone")) await voice.start();
  }
  const menuAttachments = menu?.deleted === true ? undefined : menu?.attachments?.filter(
    (attachment) => !!attachment.serverId,
  );
  const canSaveEdit = editTarget !== null && isEditChange(editTarget.text, text) && !editSaving;
  const canSend = !isReadOnly && (!isForumPost || !!postBody?.eventId) && !editing && !sending && !preparingAttachment &&
    (text.trim().length > 0 || !!attachments.photo || !!attachments.file || !!location);
  const selectedText = selection ? text.slice(selection.start, selection.end).trim() : "";
  const displayName =
    chat === null
      ? "…"
      : chat.directchat
        ? chatDisplayName({ chat, members, profiles, selfUserid: currentUserId })
        : (timeline.projection?.displayName ??
          chatDisplayName({ chat, members, profiles, selfUserid: currentUserId }));

  async function handlePickAttachment(kind: AttachmentKind | "location") {
    if (preparingAttachment || sending || editing || isReadOnly) return;
    setAttachmentsOpen(false);
    setError(undefined);
    if (!(await allowed(kind === "photo" ? "photos" : kind === "file" ? "files" : "location"))) return;
    setPickingAttachment(kind);
    try {
      if (kind === "location") {
        setLocation(await getMessageCoordinates());
        return;
      }
      const selection = await (kind === "photo" ? pickMessagePhoto() : pickMessageFile());
      if (selection) setAttachments((current) => ({ ...current, [kind]: selection }));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Der Anhang konnte nicht ausgewählt werden.");
    } finally {
      setPickingAttachment(undefined);
    }
  }

  async function handleSend() {
    if (!canSend || sendLock.current) return;
    sendLock.current = true;
    setAttachmentsOpen(false);
    setError(undefined);
    setSending(true);
    try {
      await chatWriter.sendMessage(
        chatId,
        [text.trim(), location && `[${LOCATION_LINK_LABEL}](${locationLink(location)})`].filter(Boolean).join("\n\n"),
        quote === null
          ? isForumPost && postBody?.eventId
            ? { target: postBody.eventId, quote: postBody.text ?? "" }
            : undefined
          : { target: quote.target, quote: quote.text },
        attachments,
      );
      setAttachments({});
      setLocation(undefined);
      setSelectedTag(null);
      setTargetId(null);
      await clearDraft();
      setQuote((current) => (current === quote ? null : current));
      setSelection(undefined);
      setRestoredSelection(undefined);
    } catch (caughtError) {
      setError(describeSendError(caughtError));
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  }

  function handleFormat(format: MessageFormat) {
    if (!selection) return;
    const formatted = formatMessageSelection(text, selection, format);
    if (!formatted) return;
    inputRef.current?.focus();
    updateText(formatted.text);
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
      if (router.canGoBack()) router.back();
      else router.push("/");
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

  const canLeave = chat !== null && access === "active" && chat.role !== "owner";
  // Moderation is a client convention (ADR-008): the owner of a chat whose header says
  // `moderation: true` may delete foreign messages. The projector checks the same rule.
  const canModerate = chat !== null && chat.role === "owner" && header?.moderation === true;
  const canInvite =
    chat !== null && access === "active" && chat.role === "owner" && !chat.directchat && !isForumPost;

  return (
    <YStack flex={1} backgroundColor="background" pb={insets.bottom}>
      <Header
        title={isForumPost ? (forum && chatKind(forum) === "forum" ? chatTitle(forum) : "Forum") : displayName}
        avatar={isForumPost ? undefined : {
          label: `Avatar für ${displayName}`,
          placeholder: displayName[0]?.toUpperCase() ?? "A",
          image: chat?.directchat && directPeerUserid
            ? profileAvatarImages[directPeerUserid.toLowerCase()]
            : groupImage,
          userHash: directChatPeerHash(chat, members, profiles, currentUserId),
        }}
        showBackButton={true}
        onTitlePress={!isForumPost && chat !== null ? () => openChatInfo(chat.id) : undefined}
        titleLabel="Chat-Infos öffnen"
        action={
          !isForumPost && (canInvite || canLeave || isLabMainChat) ? (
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
        {isForumPost && <MessageSearchInput
          value={searchQuery}
          onChange={(value) => {
            setSearchQuery(value);
            setSearchIndex(0);
          }}
          chatOnly
        />}
        {isForumPost && postBody && (
          <YStack backgroundColor="backgroundElement" p={Spacing.three} gap={Spacing.one}>
            <Text color="text" fontWeight="700">{displayName}</Text>
            <Text color="text" fontWeight="700">{profileName(postBody.author, profiles)}</Text>
            <ScrollView maxH={Spacing.maxNewMessageHeight}>
              <Text color="text">{postBody.text}</Text>
            </ScrollView>
            {postBody.deleted !== true && postBody.eventId !== null && (
              <ForumVoteButton
                score={timeline.projection?.forumVotes?.[postBody.eventId]?.score ?? 0}
                ownVote={timeline.projection?.forumVotes?.[postBody.eventId]?.ownVote ?? null}
                onVote={isReadOnly || postBody.author.toLowerCase() === currentUserId.toLowerCase() ||
                  timeline.pending[postBody.serverId] !== undefined ? undefined : (value) => {
                    if (postBody.eventId !== null) toggleForumVote(
                      postBody.eventId, value, timeline.projection?.forumVotes?.[postBody.eventId]?.ownVote !== value,
                    );
                  }}
              />
            )}
            <Text color="textSecondary">Bewertungen sind nicht geschützt und können unvollständig sein.</Text>
          </YStack>
        )}
        {isForumPost && !postBody && !timeline.loading && !timeline.error && !joiningPost && chat?.joined && (
          <Text color="textSecondary">Der Beitragstext ist nicht verfügbar.</Text>
        )}
        {isLabChat && (
          <ReminderPin
            reminders={timeline.projection?.reminders ?? []}
            nowMs={nowMs}
            onOpen={() => router.push({ pathname: "/reminders/[chatId]", params: { chatId: String(chatId) } })}
          />
        )}
        {!isForumPost && <MessageSearchInput
          value={searchQuery}
          onChange={(value) => {
            setSearchQuery(value);
            setSearchIndex(0);
          }}
          chatOnly
        />}
        {isStudyRoom && !searching && (
          <QuestionPin questions={studyQuestions} profiles={profiles} onOpen={setTargetId} />
        )}
        {searching && (
          <ChatSearchNavigation
            count={searchCount}
            index={activeIndex}
            error={searchResult?.error}
            onNavigate={setSearchIndex}
          />
        )}
        {!searching && strictTags.length > 0 && (
          <MessageTagFilter
            tags={strictTags}
            selected={activeTag}
            onSelect={(tag) => {
              setTargetId(null);
              setSelectedTag(tag);
            }}
          />
        )}
        {reactionError && (
          <Text color="error" px={Spacing.three}>
            {reactionError}
          </Text>
        )}
        {profileAvatarError && (
          <Text color="error" px={Spacing.three} role="alert">
            {profileAvatarError}
          </Text>
        )}
        <YStack flex={1} position="relative" overflow="hidden">
          {background && !isForumPost && (
            <YStack position="absolute" t={0} r={0} b={0} l={0} z={0} pointerEvents="none">
              <Image
                source={{ uri: background.source }}
                style={chatBackgroundStyle}
                resizeMode="cover"
              />
            </YStack>
          )}
          <YStack flex={1} position="relative" z={1}>
            {!chatLoading && chat === null ? (
              <YStack flex={1} items="center" justify="center">
                <Text color="textSecondary">Dieser Chat ist nicht verfügbar.</Text>
              </YStack>
            ) : (
              <StrictTimeline
                projection={displayedProjection}
                unreadBoundaryServerId={unreadBoundaryServerId}
                times={timeline.times}
                selfUserid={currentUserId}
                profiles={profiles}
                profileAvatarImages={profileAvatarImages}
                isDirectChat={chat?.directchat === true}
                loading={chatLoading || timeline.loading}
                error={timeline.error}
                highlightedId={activeTargetId}
                pending={timeline.pending}
                readOnly={isReadOnly}
                ownerUserid={chat?.ownerUserid ?? null}
                currentMemberIds={currentMemberIds}
                canModerate={canModerate}
                tagFilter={activeTag}
                onReact={reactToMessage}
                onEditTags={editTags}
                onReply={startReply}
                onOpenMenu={setMenu}
                onDiscard={setDiscardClientMessageId}
                onEdit={startEditItem}
                onDelete={startDeleteItem}
                questions={timelineQuestions}
                onForumVote={isForumPost ? toggleForumVote : undefined}
                forumCard={isForumPost}
                onForward={forwardItem}
              />
            )}
          </YStack>
        </YStack>
        {failedEvents.length > 0 && (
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
        <YStack px={Spacing.three} py={Spacing.three}>
          <Text color="textSecondary">{readOnlyNotice}</Text>
          {!!joinPostError && <Text color="error">{joinPostError}</Text>}
          {isForumPost && !!joinPostError && !joiningPost && (
            <Button onPress={() => void joinPost()}>Erneut versuchen</Button>
          )}
        </YStack>
      ) : (
        !searching && (
          <KeyboardAvoidingView behavior="padding">
            {editingTarget !== null && (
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
            <YStack
              display={editingTarget === null ? "flex" : "none"}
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
              {!editing && (
                <YStack gap={Spacing.one}>
                  {pickingAttachment && (
                    <Text role="status" color="textSecondary">
                      {pickingAttachment === "location" ? "Standort wird ermittelt …" :
                        pickingAttachment === "photo" ? "Bild wird vorbereitet …" : "Datei wird gelesen …"}
                    </Text>
                  )}
                  {voice.status === "starting" && <Text role="status" color="textSecondary">Mikrofon wird geöffnet …</Text>}
                  {voice.status === "finishing" && <Text role="status" color="textSecondary">Aufnahme wird verarbeitet …</Text>}
                  {voice.status === "recording" && (
                    <XStack items="center" gap={Spacing.two} flexWrap="wrap">
                      <YStack w={8} h={8} rounded={4} backgroundColor="error" aria-hidden />
                      <Text role="status" color="text">Aufnahme läuft · max. 60 Sekunden</Text>
                      <Button size="sm" variant="quiet" onPress={() => void voice.finish(true)}>Verwerfen</Button>
                    </XStack>
                  )}
                  {location && (
                    <XStack items="flex-start" gap={Spacing.two} px={Spacing.two}>
                      <YStack flex={1} minW={0}><LocationPreview coordinates={location} /></YStack>
                      <Button size="sm" variant="quiet" disabled={sending} aria-label="Standort entfernen"
                        onPress={() => setLocation(undefined)}>×</Button>
                    </XStack>
                  )}
                  {(["photo", "file"] as const).map((kind) => {
                    const attachment = attachments[kind];
                    return attachment && (
                      <XStack key={kind} items="center" gap={Spacing.two} backgroundColor="backgroundElement" px={Spacing.two}
                        self={kind === "photo" ? "flex-start" : "stretch"}>
                        {kind === "photo"
                          ? <Image accessibilityLabel="Bildvorschau" source={{ uri: attachment.uri }}
                              style={draftPhotoPreviewStyle} resizeMode="contain" />
                          : <Text color="text" flex={1} numberOfLines={1}>
                            {voiceFormat(attachment.name) ? "Sprachnachricht" : attachment.name}
                          </Text>}
                        <Button size="sm" variant="quiet" disabled={sending}
                          aria-label={kind === "photo" ? "Bild entfernen" : `${attachment.name} entfernen`}
                          onPress={() => setAttachments((current) => ({ ...current, [kind]: undefined }))}>×</Button>
                      </XStack>
                    );
                  })}
                </YStack>
              )}
              <XStack gap={Spacing.two} items="flex-end">
                {!editing && (
                  <Popover open={attachmentsOpen} onOpenChange={setAttachmentsOpen}
                    placement="top-start" offset={Spacing.one} disableFocus>
                  <Popover.Trigger asChild>
                  <Button circular size="lg" mb={2} borderWidth={1} borderColor="backgroundSelected"
                    backgroundColor={attachmentsOpen ? "backgroundSelected" : "backgroundElement"} aria-label="Anhang hinzufügen"
                    aria-expanded={attachmentsOpen} disabled={preparingAttachment || sending}
                    onMouseDown={(event) => {
                      const input = inputRef.current;
                      if (input && "matches" in input && input.matches(":focus")) event.preventDefault();
                    }}>
                    <Plus color="text" aria-hidden />
                  </Button>
                  </Popover.Trigger>
                  <Popover.Content aria-label="Anhang auswählen" gap={Spacing.one}
                    p={Spacing.one} rounded={Spacing.two} backgroundColor="backgroundElement"
                    borderWidth={1} borderColor="backgroundSelected">
                    <Button size="sm" variant="quiet" aria-label="Bild anhängen"
                      onPress={() => void handlePickAttachment("photo")}>Bild</Button>
                    <Button size="sm" variant="quiet" aria-label="Datei anhängen"
                      disabled={!!attachments.file && !!voiceFormat(attachments.file.name)}
                      onPress={() => void handlePickAttachment("file")}>Datei</Button>
                    <Button size="sm" variant="quiet" onPress={() => {
                      setAttachmentsOpen(false);
                      setLocationPickerOpen(true);
                    }}>Standort</Button>
                  </Popover.Content>
                  </Popover>
                )}
                <TextArea
                  ref={inputRef}
                  flex={1}
                  minW={0}
                  value={text}
                  onChangeText={(value) => {
                    updateText(value);
                    setSelection(undefined);
                    setRestoredSelection(undefined);
                  }}
                  selection={restoredSelection}
                  onSelectionChange={({ nativeEvent }) => updateSelection(nativeEvent.selection)}
                  onKeyUp={syncBrowserSelection}
                  onClick={syncBrowserSelection}
                  placeholder={isForumPost ? "Kommentar…" : "Nachricht…"}
                  fontSize={font(16)}
                  maxLength={MAX_MESSAGE_LENGTH}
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
                    if (key === "Escape" && attachmentsOpen) setAttachmentsOpen(false);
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
                        Math.max(Spacing.inputHeight, e.nativeEvent.contentSize.height),
                      ),
                    )
                  }
                />
                <Button
                  aria-label={editing ? "Änderung speichern" : isForumPost ? "Kommentar senden" : "Nachricht senden"}
                  disabled={editing ? !canSaveEdit : !canSend}
                  onPress={() => void (editing ? handleSaveEdit() : handleSend())}
                  circular
                  size="lg"
                  mb={2}
                  backgroundColor={
                    (editing ? canSaveEdit : canSend) ? "accent" : "backgroundSelected"
                  }
                >
                  {sending || editSaving ? <Spinner color="text" /> : <SendHorizontal color="text" />}
                </Button>
                {!editing && (
                  <Button circular size="lg" mb={2}
                    backgroundColor={voice.status === "recording" ? "error" : "accent"}
                    aria-label={voice.status === "recording" ? "Aufnahme beenden und übernehmen" : "Sprachnachricht aufnehmen"}
                    disabled={isReadOnly || sending || !!attachments.file ||
                      (preparingAttachment && voice.status !== "recording")}
                    onPress={() => {
                      setAttachmentsOpen(false);
                      if (voice.status === "recording") void voice.finish(false);
                      else void startVoice();
                    }}>
                    {voice.status === "recording" ? <Square color="errorText" aria-hidden /> :
                      voice.status === "starting" || voice.status === "finishing"
                        ? <Spinner color="accentContrast" /> : <Mic color="accentContrast" aria-hidden />}
                  </Button>
                )}
              </XStack>

              {!!selectedText && (
                <XStack role="group" aria-label="Text formatieren" gap={Spacing.two}>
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

              {!!(error ?? draftError) && (
                <Text color="error">{error ?? draftError}</Text>
              )}
            </YStack>
          </KeyboardAvoidingView>
        )
      )}
      <PermissionDialog {...permissionGate.dialog} />
      {locationPickerOpen && !isReadOnly && !editing && (
        <LocationPicker
          onCancel={() => setLocationPickerOpen(false)}
          onUseCurrent={() => {
            setLocationPickerOpen(false);
            void handlePickAttachment("location");
          }}
          onPick={(coordinates) => {
            setLocation(coordinates);
            setLocationPickerOpen(false);
          }}
        />
      )}
      <ConfirmDialog
        visible={menu !== null && isReadOnly && !!menuAttachments?.length}
        title="Nachrichtenoptionen"
        message="Anhänge"
        confirmLabel="Schließen"
        destructive={false}
        onConfirm={() => setMenu(null)}
        onCancel={() => setMenu(null)}
      >
        {menuAttachments?.map((attachment) => <SaveMessageAttachment key={attachment.kind} attachment={attachment} />)}
      </ConfirmDialog>
      <ConfirmDialog
        visible={menu !== null && !isReadOnly}
        title="Nachrichtenoptionen"
        message="Sichtbar für alle Mitglieder dieses Chats, nicht abgesichert."
        confirmLabel="Tags bearbeiten"
        cancelLabel="Schließen"
        destructive={false}
        onConfirm={() => {
          if (menu !== null) {
            editTags(
              strictTarget(menu),
              timeline.projection === null
                ? NO_TAGS
                : tagDisplays(timeline.projection, strictTarget(menu)),
            );
          }
          setMenu(null);
        }}
        onCancel={() => setMenu(null)}
      >
        {menuAttachments?.map((attachment) => <SaveMessageAttachment key={attachment.kind} attachment={attachment} />)}
        <MessageReactionPicker
          selected={menuReactions}
          onSelect={(emoji) => {
            if (menu !== null) {
              reactToMessage(strictTarget(menu), emoji, menuReactions.includes(emoji));
            }
            setMenu(null);
          }}
        />
        <Button
          size="sm"
          variant="quiet"
          onPress={() => {
            if (menu !== null) startReply(menu);
            setMenu(null);
          }}
        >
          Antworten
        </Button>
        {!isReadOnly &&
          menu !== null &&
          canForwardText(menu.text, menu.deleted === true) && (
            <Button
              size="sm"
              variant="quiet"
              onPress={() => {
                forwardItem(menu);
                setMenu(null);
              }}
            >
              Weiterleiten
            </Button>
          )}
        {/* The native options menu has no own component, so the edit and delete entries live
            here. The web popover renders the same two entries itself. */}
        {menu !== null &&
          canEditStrictItem(menu, currentUserId, timeline.pending[menu.serverId]) && (
            <Button
              size="sm"
              variant="quiet"
              onPress={() => {
                startEditItem(menu);
                setMenu(null);
              }}
            >
              Nachricht bearbeiten
            </Button>
          )}
        {menu !== null &&
          canDeleteStrictItem(
            menu,
            {
              selfUserid: currentUserId,
              ownerUserid: chat?.ownerUserid ?? null,
              moderation: canModerate,
            },
            timeline.pending[menu.serverId],
          ) && (
            <Button
              size="sm"
              variant="quiet"
              color="error"
              onPress={() => {
                startDeleteItem(menu);
                setMenu(null);
              }}
            >
              Nachricht löschen
            </Button>
          )}
        {menu !== null && isStudyRoom && !isReadOnly && canMarkQuestion(menu) && (
          <Button
            size="sm"
            variant="quiet"
            onPress={() => {
              toggleQuestion(menu);
              setMenu(null);
            }}
          >
            {questionsByTarget.has(strictTarget(menu))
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
