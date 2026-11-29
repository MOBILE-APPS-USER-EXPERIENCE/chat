import type { ChatRowAction } from "./use-chat-row-gestures";

/**
 * Web: no swipe (mouse users use the ⋯ menu) and no accessibility actions, which React would
 * pass to the DOM and warn about. The ⋯ button is the accessible way on web.
 */
export function useChatRowGestures(_options: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actionsWidth: number;
  actions: readonly ChatRowAction[];
}) {
  return { offset: 0, surface: {}, accessibility: {} };
}
