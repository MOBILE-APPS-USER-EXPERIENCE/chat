import type { AccessibilityActionEvent } from "react-native";

/**
 * Screen readers (VoiceOver/TalkBack) cannot long-press. This adds a "Nachrichtenoptionen" action
 * that opens the message menu instead. The web version returns nothing, see the `.web.ts` file.
 */
export function useMenuAccessibility(onOpenMenu: () => void) {
  return {
    accessibilityActions: [{ name: "longpress", label: "Nachrichtenoptionen" }],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "longpress") onOpenMenu();
    },
  };
}
