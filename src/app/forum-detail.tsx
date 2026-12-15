import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button } from "@/components/controls";
import Header from "@/components/header";
import { Spacing } from "@/config/layout";
import type { ForumPost } from "@/envelope";
import { useChats } from "@/hooks/use-chats";
import { useForumFeed } from "@/hooks/use-forum-feed";
import { useForumScores } from "@/hooks/use-forum-scores";
import { useNow } from "@/hooks/use-now";
import { useProfiles } from "@/hooks/use-profiles";
import { chatWriter, syncRuntime } from "@/messaging/runtime";
import { useSession } from "@/session/useSession";
import { chatHeader, chatTitle } from "@/utils/chat-header";
import { formatChatListTime } from "@/utils/chat-list-view";
import { selectForums, sortForumPosts } from "@/utils/forum";
import { profileName } from "@/utils/strict-timeline";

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
              return (
                <YStack key={`${post.author}:${post.eventId}`} gap={Spacing.one} backgroundColor="backgroundElement" p={Spacing.three}>
                  <Button justify="flex-start" onPress={() => router.push({
                    pathname: "/chat/[chatId]", params: { chatId: String(post.chat) },
                  })}>{post.title}</Button>
                  {!!post.preview && <Text color="textSecondary">{post.preview}</Text>}
                  <XStack items="center" justify="space-between" gap={Spacing.two}>
                    <Text color="textSecondary" flex={1}>
                      {profileName(post.author, profiles)} · {time === undefined ? "–" : formatChatListTime(time, now)} · {scores[post.chat] ?? "–"}
                    </Text>
                    {canDelete && <Button size="sm" onPress={() => setDeleting(post)}>Ausblenden</Button>}
                  </XStack>
                </YStack>
              );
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
