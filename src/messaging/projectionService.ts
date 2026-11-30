import { projectChat, strictInfoOf } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type {
  ChatProjectionRow,
  ProjectedReactionInput,
  ProjectedTagInput,
} from "../storage/types";
import { lastVisibleMessage, toProjectionInput } from "./strictChat";

/**
 * Bumped whenever the projection output changes shape. A stored state row with a different
 * version is treated as stale, so the chat is rebuilt with the new code.
 */
export const PROJECTION_VERSION = 1;

/** Maximum length of the stored preview text, in UTF-16 units. */
const MAX_LAST_TEXT = 200;

const DEFAULT_DEBOUNCE_MS = 250;

export type ProjectionDeps = {
  storage: Pick<
    AccountStorage,
    "chats" | "messages" | "messageTags" | "messageReactions" | "chatProjections"
  >;
  /** Injected clock; this service never calls `Date.now()` itself. */
  now: () => number;
  /** False once the account this service belongs to is no longer the active one. */
  isCurrent: () => boolean;
  /** Debounce delay of `schedule()`. */
  debounceMs?: number;
  /**
   * Called after a rebuild wrote the state row. The chat list and the account-wide search read
   * the projection tables, so they must reload when a rebuild changed them.
   */
  onRebuilt?: (chatId: number) => void;
};

export type RebuildResult =
  | "projected" // the tag/reaction tables and the state row were written
  | "skipped" // unknown chat, or a foreign chat (never projected into tables)
  | "aborted"; // isCurrent() turned false, the state row was not written

/**
 * Stable key of a member list, used to detect a membership change without storing the list.
 * Sorted by userid so the order the repository returns cannot produce a false difference.
 */
export function membersKeyOf(
  members: readonly { userid: string; role: string }[],
): string {
  return JSON.stringify(
    members
      .map((member) => [member.userid.toLowerCase(), member.role] as const)
      .sort((left, right) =>
        left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0,
      ),
  );
}

/** Clips to `MAX_LAST_TEXT` UTF-16 units without splitting a surrogate pair. */
function clipText(text: string): string {
  if (text.length <= MAX_LAST_TEXT) return text;
  let end = MAX_LAST_TEXT;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * Fills the projection tables of strict chats (ADR-006 class A, ADR-007) from the stored log.
 *
 * Strategy: full rebuild. `rebuildChat` loads the whole log, runs the pure projector and replaces
 * the `origin = 'event'` rows of the chat. `origin = 'local'` rows are never touched, so the
 * inert legacy rows of a chat that became strict survive (ADR-006 rule 10).
 *
 * Crash safety: the state row is written LAST. A crash between the table writes and the state
 * write leaves a stale state, which the next trigger treats as "rebuild again".
 */
export class ProjectionService {
  private readonly debounceMs: number;
  private disposed = false;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly running = new Set<number>();
  private readonly dirty = new Set<number>();

  constructor(private readonly deps: ProjectionDeps) {
    this.debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  }

  /**
   * Rebuilds one chat. Foreign chats are skipped, so their local tags and reactions are never
   * replaced by projected rows.
   */
  async rebuildChat(chatId: number): Promise<RebuildResult> {
    const { storage } = this.deps;
    const chat = await storage.chats.get(chatId);
    if (!this.alive()) return "aborted";
    if (chat === null) return "skipped";
    if (strictInfoOf(chat) === null) return "skipped";

    const [members, rows] = await Promise.all([
      storage.chats.listMembers(chatId),
      storage.messages.listAll(chatId),
    ]);
    if (!this.alive()) return "aborted";

    const projection = projectChat(
      toProjectionInput({ chat, members, rows, selfUserid: null }),
    );

    const tagRows: ProjectedTagInput[] = [];
    for (const [target, tags] of Object.entries(projection.tags)) {
      for (const tag of tags) {
        tagRows.push({ target, tagKey: tag.key, display: tag.display });
      }
    }
    const reactionRows: ProjectedReactionInput[] = [];
    for (const [target, byEmoji] of Object.entries(projection.reactions)) {
      for (const [emoji, authors] of Object.entries(byEmoji)) {
        for (const userid of authors) {
          reactionRows.push({ target, userid, emoji });
        }
      }
    }

    const last = lastVisibleMessage(projection);
    const lastRow =
      last === null ? undefined : rows.find((row) => row.id === last.serverId);
    const now = this.deps.now();
    const state: ChatProjectionRow = {
      chatId,
      version: PROJECTION_VERSION,
      upToId: rows.reduce((max, row) => (row.id > max ? row.id : max), 0),
      membersKey: membersKeyOf(members),
      displayName: projection.displayName,
      lastVisibleId: last?.serverId ?? null,
      lastText: last === null ? null : clipText(last.text ?? ""),
      lastAuthor: last?.author ?? null,
      lastTime: lastRow === undefined ? null : lastRow.sentAt ?? lastRow.receivedAt,
      updatedAt: now,
    };

    await storage.messageTags.replaceProjected(chatId, tagRows, now);
    if (!this.alive()) return "aborted";
    await storage.messageReactions.replaceProjected(chatId, reactionRows, now);
    if (!this.alive()) return "aborted";
    // Last on purpose: a stale state row means the tables may be incomplete.
    await storage.chatProjections.upsert(state);
    this.deps.onRebuilt?.(chatId);
    return "projected";
  }

  /**
   * Requests a rebuild of one chat, debounced. At most one rebuild per chat runs at a time; a
   * request that arrives while one runs is remembered and rebuilt once more afterwards.
   */
  schedule(chatId: number): void {
    if (this.disposed) return;
    if (this.running.has(chatId)) {
      this.dirty.add(chatId);
      return;
    }
    if (this.timers.has(chatId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(chatId);
      void this.run(chatId);
    }, this.debounceMs);
    this.timers.set(chatId, timer);
  }

  /** After this, no new rebuild starts. A running rebuild finishes. */
  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.dirty.clear();
  }

  private async run(chatId: number): Promise<void> {
    if (this.disposed) return;
    this.running.add(chatId);
    try {
      await this.rebuildChat(chatId);
    } catch {
      // A failed rebuild leaves the state row stale, so the next trigger rebuilds again.
    } finally {
      this.running.delete(chatId);
    }
    if (this.dirty.delete(chatId)) this.schedule(chatId);
  }

  private alive(): boolean {
    return !this.disposed && this.deps.isCurrent();
  }
}
