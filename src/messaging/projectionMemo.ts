import { projectChat, strictInfoOf } from "../envelope";
import type { ProjectChatInput, ProjectChatResult } from "../envelope";
import type { ChatRow, MemberRole, RawMessage } from "../storage/types";
import { membersKeyOf } from "./projectionService";

/** How many chats the memo keeps. Account-wide callers touch every strict chat per keystroke. */
const DEFAULT_CAPACITY = 8;

/**
 * Identity of one projection input. `maxRowId` is the highest server id of the rows, so a chat
 * whose newest row changed is re-projected; `membersKey` and `strictFromId` cover the two inputs
 * that change without a new row (a membership change and a detected upgrade). `selfUserid` is part
 * of the key because the projector reads it (`preference.set` acceptance) and the memo is shared
 * by every account of the app session. `chatName` is part of the key because the projected display
 * name and the strict decision come from it.
 */
export type ProjectionMemoKey = {
  chatId: number;
  chatName: string;
  maxRowId: number;
  membersKey: string;
  strictFromId: number;
  selfUserid: string | null;
};

function keyOf(key: ProjectionMemoKey): string {
  return JSON.stringify([
    key.chatId,
    key.chatName,
    key.maxRowId,
    key.membersKey,
    key.strictFromId,
    key.selfUserid,
  ]);
}

/**
 * Small LRU around `projectChat` (ADR-007). Account-wide callers (chat-list previews, search,
 * the `joined` self-heal) project the same strict chats over and over; without a memo a keystroke
 * in the search box re-projects every strict chat. The chat screen does not use this: its
 * projection carries the pending outbox overlay, which is not part of the key.
 *
 * The cache is keyed by the input identity, never by time, so a stale entry can only be returned
 * when the input is identical. `clear()` is called when the account changes.
 */
export class ProjectionMemo {
  private readonly entries = new Map<string, ProjectChatResult>();

  constructor(private readonly capacity: number = DEFAULT_CAPACITY) {}

  /** Returns the cached projection of `input`, or projects and caches it. */
  project(input: ProjectChatInput, key: ProjectionMemoKey): ProjectChatResult {
    const id = keyOf(key);
    const cached = this.entries.get(id);
    if (cached !== undefined) {
      // Re-insert to mark it as the most recently used entry.
      this.entries.delete(id);
      this.entries.set(id, cached);
      return cached;
    }
    const projection = projectChat(input);
    this.entries.set(id, projection);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
    return projection;
  }

  /** Drops every entry. Called when the active account changes. */
  clear(): void {
    this.entries.clear();
  }

  /** Number of cached projections; for tests. */
  get size(): number {
    return this.entries.size;
  }
}

/** The memo shared by the account-wide callers. */
export const projectionMemo = new ProjectionMemo();

/**
 * Projects one strict chat through the memo. The key is derived from the same inputs the
 * projection is built from, so a caller only has to pass what it already loaded. `memo` defaults
 * to the shared instance; a test passes its own so cases cannot see each other's entries.
 */
export function projectChatMemoized(args: {
  chat: ChatRow;
  members: readonly { userid: string; role: MemberRole }[];
  rows: readonly RawMessage[];
  selfUserid: string | null;
  input: ProjectChatInput;
  memo?: ProjectionMemo;
}): ProjectChatResult {
  const { chat, members, rows, selfUserid, input } = args;
  const memo = args.memo ?? projectionMemo;
  return memo.project(input, {
    chatId: chat.id,
    chatName: chat.name,
    maxRowId: rows.reduce((max, row) => (row.id > max ? row.id : max), 0),
    membersKey: membersKeyOf(members),
    strictFromId: strictInfoOf(chat)?.startServerId ?? 0,
    selfUserid,
  });
}
