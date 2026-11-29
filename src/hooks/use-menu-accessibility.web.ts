/**
 * Web has no accessibility actions; React would pass the props to the DOM and warn.
 * On web the visible options button (⌄) opens the menu for keyboard and screen reader users.
 */
export function useMenuAccessibility(_onOpenMenu: () => void) {
  return {};
}
