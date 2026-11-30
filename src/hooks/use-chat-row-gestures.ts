import { useMemo, useState } from "react";
import { PanResponder, type AccessibilityActionEvent } from "react-native";

import { isHorizontalSwipe } from "@/utils/message-reply";

export type ChatRowAction = { name: string; label: string; onAction: () => void };

/**
 * Swipe left on a chat row to show its actions (iOS/Android). Uses PanResponder like the message
 * swipe (use-message-swipe.ts). The actions are also offered as accessibility actions, because
 * screen reader users cannot swipe. The web version has neither, see the `.web.ts` file.
 * `open` is controlled by the list, so only one row is open at a time.
 */
export function useChatRowGestures({ open, onOpenChange, actionsWidth, actions }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actionsWidth: number;
  actions: readonly ChatRowAction[];
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const enabled = actions.length > 0;

  const { panHandlers } = useMemo(() => {
    const base = open ? -actionsWidth : 0;
    const clamp = (dx: number) => Math.max(-actionsWidth, Math.min(0, base + dx));
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) =>
        enabled && numberActiveTouches === 1 && isHorizontalSwipe(dx, dy),
      onPanResponderMove: (_, { dx }) => setDrag(clamp(dx)),
      onPanResponderRelease: (_, { dx }) => {
        setDrag(null);
        onOpenChange(clamp(dx) < -actionsWidth / 2);
      },
      onPanResponderTerminate: () => setDrag(null),
    });
  }, [open, actionsWidth, enabled, onOpenChange]);

  return {
    offset: drag ?? (open ? -actionsWidth : 0),
    surface: panHandlers,
    accessibility: {
      accessibilityActions: actions.map(({ name, label }) => ({ name, label })),
      onAccessibilityAction: (event: AccessibilityActionEvent) => {
        actions.find(({ name }) => name === event.nativeEvent.actionName)?.onAction();
      },
    },
  };
}
