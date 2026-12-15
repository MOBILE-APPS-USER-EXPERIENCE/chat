import { router } from "expo-router";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Button, Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { FontSize, Spacing } from "@/config/layout";
import { useAppearance } from "@/hooks/use-appearance";
import type {
  ChatMembership,
  MembershipAction,
} from "@/hooks/use-chat-membership";
import {
  useChatRowGestures,
  type ChatRowAction,
} from "@/hooks/use-chat-row-gestures";
import type { ChatRow } from "@/storage/types";
import { canDeleteChat, canLeaveChat, deleteChatNeedsNetwork } from "@/utils/chat-permissions";
import { EllipsisVertical } from "./icons";

/** Width of one swipe action button. */
const ACTION_WIDTH = Spacing.twelve;
/** Minimum touch target of 44 × 44 (accessibility guideline), built from the spacing scale. */
const TOUCH_TARGET = Spacing.six + Spacing.one;

const LABELS: Record<MembershipAction, { short: string; long: string }> = {
  leave: { short: "Verlassen", long: "Chat verlassen" },
  delete: { short: "Löschen", long: "Chat löschen" },
};

export function openChatInfo(chatId: number) {
  router.push({
    pathname: "/chat-info/[chatId]",
    params: { chatId: String(chatId) },
  });
}

/**
 * A chat list row with leave/delete: swipe left (iOS/Android), the ⋯ menu (everywhere, needed on
 * web) and accessibility actions. All of them call the same `membership.ask`.
 */
export default function ChatRowActions({
  chat,
  name,
  open,
  onOpenChange,
  membership,
  meta,
  children,
}: Readonly<{
  chat: ChatRow;
  name: string;
  open: boolean;
  onOpenChange: (chatId: number | null) => void;
  membership: ChatMembership;
  meta?: ReactNode;
  children: ReactNode;
}>) {
  const { font, settings } = useAppearance();
  const [menuOpen, setMenuOpen] = useState(false);
  const allowed = useMemo<MembershipAction[]>(
    () =>
      [
        canLeaveChat(chat) && ("leave" as const),
        canDeleteChat(chat) && ("delete" as const),
      ].filter((action): action is MembershipAction => action !== false),
    [chat],
  );
  const { ask } = membership;
  const request = useCallback(
    (action: MembershipAction) => {
      onOpenChange(null);
      ask({ chat, name, action });
    },
    [ask, chat, name, onOpenChange],
  );

  const actions = useMemo<ChatRowAction[]>(
    () =>
      allowed
        .filter((action) => !membership.offline || (action === "delete" && !deleteChatNeedsNetwork(chat)))
        .map((action) => ({
          name: action,
          label: LABELS[action].long,
          onAction: () => request(action),
        })),
    [allowed, chat, membership.offline, request],
  );
  const setOpen = useCallback(
    (next: boolean) => onOpenChange(next ? chat.id : null),
    [chat.id, onOpenChange],
  );
  const gestures = useChatRowGestures({
    open,
    onOpenChange: setOpen,
    actionsWidth: actions.length * ACTION_WIDTH,
    actions,
  });

  return (
    <YStack overflow="hidden">
      {gestures.offset < 0 && (
        <XStack position="absolute" t={0} b={0} r={0}>
          {actions.map((action) => (
            <Button
              key={action.name}
              w={ACTION_WIDTH}
              h="100%"
              rounded={0}
              backgroundColor="error"
              color="errorText"
              disabled={membership.busy}
              aria-label={action.label}
              onPress={action.onAction}
            >
              {LABELS[action.name as MembershipAction].short}
            </Button>
          ))}
        </XStack>
      )}
      <XStack
        items="center"
        backgroundColor={"hover:backgroundSelected press:backgroundSelected"}
        rounded={settings.surfaces.cardRadius}
        x={gestures.offset}
        {...gestures.surface}
        {...gestures.accessibility}
        my={Spacing.one}
        py={Spacing.two}
      >
        <YStack flex={1} minW={0}>
          {children}
        </YStack>

        <YStack
          items="flex-end"
          justify="flex-end"
          shrink={0}
          minW={TOUCH_TARGET}
          mr={Spacing.two}
        >
          <XStack pr={Spacing.two}>{meta}</XStack>
          <Button
            variant="quiet"
            minW={TOUCH_TARGET}
            minH={TOUCH_TARGET}
            pr={0}
            aria-label={`Optionen für Chat ${name}`}
            onPress={() => setMenuOpen(true)}
          >
            <EllipsisVertical size={font(FontSize.standard)} />
          </Button>
        </YStack>
      </XStack>
      <ConfirmDialog
        visible={menuOpen}
        title={name}
        message="Chat-Optionen"
        confirmLabel="Chat-Infos"
        cancelLabel="Abbrechen"
        destructive={false}
        onConfirm={() => {
          setMenuOpen(false);
          openChatInfo(chat.id);
        }}
        onCancel={() => setMenuOpen(false)}
      >
        {allowed.map((action) => (
          <Button
            key={action}
            size="sm"
            variant="quiet"
            color="error"
            minH={TOUCH_TARGET}
            disabled={
              membership.busy || (membership.offline &&
                (action === "leave" || deleteChatNeedsNetwork(chat)))
            }
            onPress={() => {
              setMenuOpen(false);
              request(action);
            }}
          >
            {LABELS[action].long}
          </Button>
        ))}
        {membership.offline && (allowed.includes("leave") || deleteChatNeedsNetwork(chat)) && (
          <Text color="textSecondary">Verlassen und das Löschen aktiver Chats sind nur online möglich.</Text>
        )}
      </ConfirmDialog>
    </YStack>
  );
}
