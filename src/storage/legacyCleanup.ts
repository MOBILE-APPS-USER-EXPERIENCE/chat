/**
 * Removes the AsyncStorage keys of the pre-ADR-006 stores. Their data is dropped, not imported:
 * tags, reactions and the learning status now live in the typed account tables.
 */

/** The exact keys of the old single-server session. */
const LEGACY_EXACT_KEYS = ["chat.token", "chat.adminKey", "chat.baseUrl"];

/** Prefixes of the old per-account JSON blobs. */
const LEGACY_PREFIXES = [
  "chat.messageTags.v1.",
  "chat.messageReactions.v1.",
  "learningStatus.",
];

/** Minimal backend: AsyncStorage satisfies this structurally. */
export type LegacyCleanupBackend = {
  getAllKeys(): Promise<readonly string[]>;
  multiRemove(keys: readonly string[]): Promise<void>;
};

function isLegacyKey(key: string): boolean {
  return (
    LEGACY_EXACT_KEYS.includes(key) ||
    LEGACY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/**
 * Deletes exactly the legacy keys and nothing else. Idempotent: with no matching key it does not
 * call `multiRemove` at all.
 */
export async function removeLegacyKeys(
  backend: LegacyCleanupBackend,
): Promise<void> {
  const keys = (await backend.getAllKeys()).filter(isLegacyKey);
  if (keys.length === 0) return;
  await backend.multiRemove(keys);
}
