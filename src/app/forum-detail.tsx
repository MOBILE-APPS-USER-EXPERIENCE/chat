import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import ForumVoteButton from "@/components/forum-vote-button";
import Header from "@/components/header";
import { EllipsisVertical } from "@/components/icons";
import { Spacing } from "@/config/layout";
import type { ForumPost } from "@/envelope";
import { useChat } from "@/hooks/use-chat";
import { useChatTimeline } from "@/hooks/use-chat-timeline";
import { useChats } from "@/hooks/use-chats";
import { useForumFeed } from "@/hooks/use-forum-feed";
import { useForumScores } from "@/hooks/use-forum-scores";
import { useNow } from "@/hooks/use-now";
import { useOutbox } from "@/hooks/use-outbox";
import { useProfiles } from "@/hooks/use-profiles";
import { chatWriter, syncRuntime } from "@/messaging/runtime";
import { useSession } from "@/session/useSession";
import { describeChatActionError } from "@/utils/chat-actions";
import { chatHeader, chatTitle } from "@/utils/chat-header";
import { formatChatListTime } from "@/utils/chat-list-view";
import { forumPostBody, selectForums, sortForumPosts } from "@/utils/forum";
import { describeOutboxError, describeSendError, failedNonMessageEvents } from "@/utils/strict-outbox";
import { profileName } from "@/utils/strict-timeline";

function PostCard({ post, forumId, selfUserid, author, time, canDelete, onDelete }: Readonly<{
  post: ForumPost;
  forumId: number;
  selfUserid: string;
  author: string;
  time: string;
  canDelete: boolean;
  onDelete: () => void;
}>) {
  const { chat } = useChat(post.chat);
  const outbox = useOutbox(post.chat);
  const timeline = useChatTimeline(post.chat, selfUserid, outbox.pending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const body = timeline.projection && forumPostBody(timeline.projection, chat?.ownerUserid ?? null);
  const vote = body?.eventId ? timeline.projection?.forumVotes?.[body.eventId] : undefined;
  const target = body?.eventId;
  const failedEvents = failedNonMessageEvents(Object.values(timeline.pending));
  const canVote = !!target && body.deleted !== true && chat !== null && !timeline.loading && !timeline.error &&
    chat.lastPolledAt !== null && chat.missingSince === null && chat.goneAt === null &&
    body.author.toLowerCase() !== selfUserid.toLowerCase() && !busy;

  async function castVote(value: 1 | -1) {
    if (!canVote || !target || !chat) return;
    setBusy(true);
    setError(undefined);
    let joining = !chat.joined;
    try {
      if (joining) await syncRuntime.joinForumPost(post.chat);
      joining = false;
      await chatWriter.setVote(post.chat, target, vote?.ownVote !== value, value);
    } catch (caught) {
      setError(joining ? describeChatActionError(caught, "join") : describeSendError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <YStack gap={Spacing.one} backgroundColor="backgroundElement" p={Spacing.three}
        role="button" aria-label={`Beitrag ${post.title} öffnen`}
        onPress={() => router.push({
          pathname: "/chat/[chatId]", params: { chatId: String(post.chat), forumId: String(forumId) },
        })}>
        <XStack items="center" justify="space-between" gap={Spacing.two}>
          <Text color="text" fontWeight="700" flex={1}>{post.title}</Text>
          {canDelete && (
            <XStack onPress={(event) => event.stopPropagation()}>
              <Button size="sm" variant="quiet" aria-label={`Optionen für ${post.title}`}
                onPress={() => setMenuOpen(true)}>
                <EllipsisVertical color="text" />
              </Button>
            </XStack>
          )}
        </XStack>
        {!!post.preview && <Text color="textSecondary">{post.preview}</Text>}
        <Text color="textSecondary">{author} · {time}</Text>
        <XStack items="center" justify="space-between" onPress={(event) => event.stopPropagation()}>
          {body && chat?.lastPolledAt !== null ? (
            <ForumVoteButton score={vote?.score ?? 0} ownVote={vote?.ownVote ?? null}
              onVote={canVote ? (value) => void castVote(value) : undefined} />
          ) : (
            <Text color="textSecondary">
              {chat?.lastPolledAt == null ? "Bewertung wird geladen …" : "Bewertung nicht verfügbar."}
            </Text>
          )}
        </XStack>
        {timeline.error && <Text color="error">Bewertung konnte nicht geladen werden.</Text>}
        {failedEvents.length > 0 && (
          <Text color="error">Änderung nicht gesendet: {describeOutboxError(failedEvents[0].lastError)}.</Text>
        )}
        {!!error && <Text color="error">{error}</Text>}
      </YStack>
      <ConfirmDialog visible={menuOpen} title={post.title} message="Beitragsoptionen"
        confirmLabel="Ausblenden" destructive={false} onCancel={() => setMenuOpen(false)}
        onConfirm={() => { setMenuOpen(false); onDelete(); }} />
    </>
  );
}

export default function ForumDetailScreen() {
  const { chatId: param } = useLocalSearchParams<{ chatId: string }>();
  const session = useSession();
  if (session.status !== "signed_in") return null;
  return <ForumDetail chatId={Number(param)} selfUserid={session.account.userid} />;
}

function ForumDetail({ chatId, selfUserid }: Readonly<{ chatId: number; selfUserid: string }>) {
  const { chats, loading, error } = useChats({ includeForums: true });
  const forum = selectForums(chats).joined.find((chat) => chat.id === chatId);
  const openForumId = forum === undefined ? null : chatId;
  const feed = useForumFeed(chatId, selfUserid);
  const { scores, error: scoresError } = useForumScores(feed.posts, selfUserid);
  const [sort, setSort] = useState<"newest" | "best">("newest");
  const posts = useMemo(() => sortForumPosts(feed.posts, sort, scores), [feed.posts, sort, scores]);
  const { profiles } = useProfiles();
  const now = useNow(60_000);
  const [deleting, setDeleting] = useState<ForumPost | null>(null);
  const [actionError, setActionError] = useState<string>();

  useFocusEffect(useCallback(() => {
    if (openForumId === null) return;
    syncRuntime.setOpenChatId(openForumId);
    return () => syncRuntime.setOpenChatId(null);
  }, [openForumId]));

  async function deletePost(post: ForumPost) {
    setDeleting(null);
    setActionError(undefined);
    try {
      await chatWriter.deletePost(chatId, post.eventId);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Beitrag konnte nicht ausgeblendet werden.");
    }
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title={forum ? chatTitle(forum) : "Forum"} />
      {loading || (forum && feed.loading) ? (
        <YStack flex={1} items="center" justify="center"><Spinner size="large" color="accent" /></YStack>
      ) : error || feed.error ? (
        <Text color="error" px={Spacing.four}>{error ?? "Beiträge konnten nicht geladen werden."}</Text>
      ) : !forum ? (
        <Text color="textSecondary" px={Spacing.four}>Forum nicht verfügbar.</Text>
      ) : (
        <ScrollView flex={1}>
          <YStack px={Spacing.four} gap={Spacing.three}>
            <Button onPress={() => router.push({ pathname: "/forum/create", params: { chatId: String(chatId) } })}>
              Beitrag erstellen
            </Button>
            <XStack gap={Spacing.two}>
              <Button size="sm" variant={sort === "newest" ? undefined : "quiet"}
                aria-pressed={sort === "newest"} onPress={() => setSort("newest")}>Neueste</Button>
              <Button size="sm" variant={sort === "best" ? undefined : "quiet"}
                aria-pressed={sort === "best"} onPress={() => setSort("best")}>Beste</Button>
            </XStack>
            <Text color="textSecondary">Bewertungen sind nicht geschützt und können unvollständig sein.</Text>
            {scoresError && <Text color="error">Bewertungen konnten nicht geladen werden.</Text>}
            {!!actionError && <Text color="error">{actionError}</Text>}
            {Object.values(feed.pending).some((item) => item.status === "failed") && (
              <Text color="error">Ein Beitrag oder eine Änderung konnte noch nicht gesendet werden.</Text>
            )}
            {feed.posts.length === 0 && <Text color="textSecondary">Noch keine Beiträge</Text>}
            {posts.map((post) => {
              const time = feed.times[post.serverId];
              const canDelete = post.author === selfUserid.toLowerCase() ||
                (forum.ownerUserid?.toLowerCase() === selfUserid.toLowerCase() && chatHeader(forum)?.moderation === true);
              return <PostCard key={`${post.author}:${post.eventId}`} post={post} forumId={chatId}
                selfUserid={selfUserid} author={profileName(post.author, profiles)}
                time={time === undefined ? "–" : formatChatListTime(time, now)}
                canDelete={canDelete} onDelete={() => setDeleting(post)} />;
            })}
          </YStack>
        </ScrollView>
      )}
      <ConfirmDialog visible={deleting !== null} title="Beitrag ausblenden"
        message="Der Beitrag wird nur in dieser App ausgeblendet."
        confirmLabel="Ausblenden" onCancel={() => setDeleting(null)}
        onConfirm={() => { if (deleting !== null) void deletePost(deleting); }} />
    </YStack>
  );
}
