// Type-only import of the storage port: no runtime value from `src/storage` is pulled in, and
// `src/messaging/ports.ts` already type-imports `AccountStorage` the same way.
import type { NewEnvelopeEvent } from "../../envelope";
import type { AccountStorage } from "../../storage/ports";
import type { ChatRow } from "../../storage/types";
import { ChatActions, type ChatActionResult } from "../chatActions";
import { AccessDeniedError, ChatActionRejectedError, ChatDeletionIncompleteError, InvalidTokenError, PendingOutboxError } from "../errors";
import type { OutgoingAttachments } from "../messageAttachments";
import { OutboxService, type OutboxDeps } from "../outboxService";
import type {
  CycleOptions,
  CycleResult,
  PollResult,
  SyncApi,
  SyncConfig,
  SyncDeps,
  BinaryResultLike,
} from "../ports";
import { projectChatMemoized, projectionMemo } from "../projectionMemo";
import { PROJECTION_VERSION, ProjectionService, projectionMembersKey } from "../projectionService";
import { parseServerTime } from "../serverTime";
import { needsJoinedEvent, postChatsOf, toProjectionInput } from "../strictChat";
import { chatHeaderOf } from "../../envelope";
import { SyncService } from "../syncService";
import type { ForegroundSignal } from "./foregroundSignal";
import type { StorageEvents } from "./storageEvents";
import { emptyForumScoreQueue, nextForumScorePoll } from "./forumScoreQueue";

const DEFAULT_INTERVAL_MS = 5000;
const FORUM_SCORE_POLL = "forum_score_poll";

class ForumScoreStorageError extends Error {
  constructor() {
    super("Could not save forum score polling time.");
  }
}

function scorePollTime(row: { value: string } | null): number | null {
  if (row === null) return null;
  const value: unknown = JSON.parse(row.value);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid forum score polling time.");
  }
  return value;
}

export type SessionLike = {
  getState(): {
    status: "initializing" | "signed_out" | "signed_in";
    account?: { id: string; userid: string };
    server?: { url: string };
  };
  subscribe(listener: () => void): () => void;
};

export type SchedulerDeps = {
  session: SessionLike;
  openAccountStorage: (accountId: string) => Promise<AccountStorage>;
  createSyncApi: (server: { url: string }) => SyncApi;
  createChatActionsApi: () => import("../ports").ChatActionsApi;
  refreshSharedImages?: () => Promise<void>;
  foreground: ForegroundSignal;
  events: StorageEvents;
  now: () => number;
  isNetworkError: (error: unknown) => boolean;
  isAccessBlocked?: () => boolean;
  onInvalidToken: () => void;
  /** Generates the local id for a newly enqueued outbox row. */
  newId: () => string;
  intervalMs?: number;
  syncConfig?: Partial<SyncConfig>;
  enableSystemChats?: boolean;
  cleanupQrLobbies?: () => Promise<void>;
};

/**
 * Mirrors `CycleResult['status']`, plus `'none'` before the first cycle ever ran and
 * `'storage_error'` for a failure to open the account storage or build the sync api — kept
 * distinct from `'offline'` (a network failure reported by a *completed* cycle) so a future UI
 * can tell the two apart.
 */
export type SyncRuntimeStatusValue =
  | CycleResult["status"]
  | "none"
  | "storage_error";
export type SyncRuntimeStatus = {
  status: SyncRuntimeStatusValue;
  lastAttemptAt: number | null;
};

/**
 * Orchestrates one `SyncService` and one `OutboxService` per signed-in account: opens/closes
 * storage as the session changes, runs cycles on an interval while the app is in the
 * foreground, drains the outbox alongside each cycle, and republishes the outcome through
 * `StorageEvents`. No Expo/React imports; everything that touches a platform or a singleton is
 * injected.
 */
export class SyncScheduler {
  private readonly intervalMs: number;

  private started = false;
  private stopped = true;
  private generation = 0;
  private currentAccountId: string | null = null;
  private storage: AccountStorage | null = null;
  private syncService: SyncService | null = null;
  private outboxService: OutboxService | null = null;
  private projectionService: ProjectionService | null = null;
  private chatActions: ChatActions | null = null;
  private syncApi: SyncApi | null = null;
  private openChatId: number | null = null;
  private forumScoreQueue = emptyForumScoreQueue();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private outboxDrainState: { inFlight: boolean; dirty: boolean } | null = null;
  /**
   * Chats whose `joined` self-heal already ran in this account session. It dies with the
   * generation, so a new account (or a restart) heals once more (ADR-007 section 5).
   */
  private healedJoinedChats = new Set<number>();
  private readonly remotelyDeletedChats = new Set<number>();
  private readonly deletingChats = new Set<number>();
  private readonly pendingEnqueues = new Map<number, Set<Promise<string>>>();
  private readonly deliveryWaiters = new Map<number, {
    eventId: string;
    finish: (error: unknown | null) => void;
  }>();

  private sessionUnsub: (() => void) | null = null;
  private foregroundUnsub: (() => void) | null = null;
  private chatsUnsub: (() => void) | null = null;
  /** Guards the projection scan against overlapping runs; a request during a run repeats it. */
  private projectionScan: { inFlight: boolean; dirty: boolean } | null = null;
  private statusSnapshot: SyncRuntimeStatus = {
    status: "none",
    lastAttemptAt: null,
  };
  private readonly statusListeners = new Set<() => void>();

  constructor(private readonly deps: SchedulerDeps) {
    this.intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.sessionUnsub = this.deps.session.subscribe(() => {
      void this.handleSessionChange();
    });
    this.foregroundUnsub = this.deps.foreground.subscribe(() => {
      this.handleForegroundChange();
    });
    // A chat-list update can carry a changed member list, which changes the projection of a
    // strict chat without a new message. The scan compares the stored members key, so an
    // unchanged list schedules nothing.
    this.chatsUnsub = this.deps.events.subscribeChats(() => {
      void this.runProjectionScan(this.generation);
    });
    void this.handleSessionChange();
  }

  stop(): void {
    if (!this.started) return;
    this.stopped = true;
    this.cancelDeliveryWaiters();
    this.started = false;
    this.generation += 1;
    this.clearTimer();
    this.sessionUnsub?.();
    this.sessionUnsub = null;
    this.foregroundUnsub?.();
    this.foregroundUnsub = null;
    this.chatsUnsub?.();
    this.chatsUnsub = null;
    this.projectionScan = null;
    const service = this.syncService;
    const outboxService = this.outboxService;
    const projectionService = this.projectionService;
    const storage = this.storage;
    this.syncService = null;
    this.outboxService = null;
    this.projectionService = null;
    this.chatActions = null;
    this.syncApi = null;
    this.storage = null;
    this.currentAccountId = null;
    this.forumScoreQueue = emptyForumScoreQueue();
    this.healedJoinedChats = new Set<number>();
    this.remotelyDeletedChats.clear();
    this.resetStatus();
    projectionMemo.clear();
    if (service !== null) service.dispose();
    if (outboxService !== null) outboxService.dispose();
    if (projectionService !== null) projectionService.dispose();
    if (storage !== null) {
      void storage.close().catch(() => {
        // Best-effort close during teardown; the caller is tearing the app down anyway.
      });
    }
  }

  setOpenChatId(chatId: number | null): void {
    this.openChatId = chatId;
    if (chatId !== this.forumScoreQueue.feedId) {
      this.forumScoreQueue = nextForumScorePoll(this.forumScoreQueue, null, [], this.deps.now()).state;
    }
  }

  getAccountStorage(accountId?: string): AccountStorage | null {
    if (accountId !== undefined && accountId !== this.currentAccountId) return null;
    return this.storage;
  }

  getStatus(): SyncRuntimeStatus {
    return this.statusSnapshot;
  }

  subscribeStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  async pollNow(chatId: number): Promise<PollResult> {
    if (this.syncService === null) return { status: "aborted" };
    let result: PollResult;
    try {
      result = await this.syncService.pollNow(chatId);
    } catch {
      // SyncService.pollNow already called onInvalidToken for an invalid token before
      // rethrowing; network and other errors are swallowed here so a manual refresh never
      // throws into the caller. The next scheduled cycle (or a later pollNow) retries.
      return { status: "aborted" };
    }
    if (
      (result.status === "ok" || result.status === "reset") &&
      result.inserted > 0
    ) {
      this.deps.events.emitMessages(chatId);
    }
    this.projectAfterPoll(chatId, result);
    return result;
  }

  async createGroup(input: {
    name: string;
    isPublic: boolean;
    moderation?: boolean;
    kind?: "group" | "study-room"
  }): Promise<ChatActionResult> {
    if (this.chatActions === null)
      throw new Error("No active account to create a chat");
    const result = await this.chatActions.createGroup(input);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  async createForum(name: string, moderation: boolean): Promise<ChatActionResult> {
    if (this.chatActions === null)
      throw new Error("No active account to create a forum");
    const result = await this.chatActions.createForum(name, moderation);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  async createForumPost(forumId: number, title: string, body: string): Promise<ChatActionResult> {
    const actions = this.chatActions;
    const storage = this.storage;
    const accountId = this.currentAccountId;
    const generation = this.generation;
    if (actions === null || storage === null || accountId === null)
      throw new Error("Forum ist noch nicht verfügbar.");
    const requireForum = async (id: number): Promise<void> => {
      if (!this.isCurrentAccount(accountId, generation) || this.storage !== storage)
        throw new Error("Die aktive Anmeldung hat sich geändert.");
      const forum = await storage.chats.get(id);
      if (!this.isCurrentAccount(accountId, generation) || this.storage !== storage)
        throw new Error("Die aktive Anmeldung hat sich geändert.");
      if (forum === null || chatHeaderOf(forum)?.kind !== "forum" || !forum.joined ||
          forum.missingSince !== null || forum.goneAt !== null)
        throw new Error("Forum ist nicht verfügbar oder du bist nicht beigetreten.");
    };
    const result = await actions.createForumPost(forumId, title, body, {
      requireForum,
      sendBody: (id, text) => this.enqueueConfirmedBody(id, text),
      publish: async (id, chatId, postTitle, preview) => {
        await requireForum(id);
        await this.enqueueEvent(id, { type: "forum.post", payload: { chat: chatId, title: postTitle, preview } });
      },
    });
    this.deps.events.emitChats();
    return result;
  }

  async createDirectChat(input: {
    name: string;
    inviteeHash: string;
  }): Promise<ChatActionResult> {
    if (this.chatActions === null)
      throw new Error("No active account to create a chat");
    const result = await this.chatActions.createDirectChat(input);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  async inviteToChat(chatId: number, hash: string): Promise<void> {
    if (this.chatActions === null)
      throw new Error("No active account to invite a person");
    const refreshed = await this.chatActions.invite(chatId, hash);
    if (refreshed) this.deps.events.emitChats();
  }

  async joinChat(chatId: number): Promise<{ refreshed: boolean }> {
    if (this.chatActions === null)
      throw new Error("No active account to join a chat");
    const result = await this.chatActions.joinChat(chatId);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  async joinForumPost(chatId: number): Promise<void> {
    const storage = this.storage;
    const actions = this.chatActions;
    const accountId = this.currentAccountId;
    const generation = this.generation;
    if (storage === null || actions === null || accountId === null) throw new Error("Keine aktive Anmeldung.");
    const chat = await storage.chats.get(chatId);
    if (!this.isCurrentAccount(accountId, generation)) throw new Error("Die aktive Anmeldung hat sich geändert.");
    if (chat === null || chatHeaderOf(chat)?.kind !== "forum-post" ||
        chat.goneAt !== null || chat.missingSince !== null) throw new Error("Beitrag ist nicht verfügbar.");
    try {
      await actions.joinForumPost(chatId, chat.joined);
    } catch (error) {
      if (!(error instanceof ChatActionRejectedError) || !this.isCurrentAccount(accountId, generation))
        throw error;
      const refreshed = await storage.chats.get(chatId);
      if (refreshed === null || !refreshed.joined || refreshed.goneAt !== null || refreshed.missingSince !== null)
        throw error;
      await actions.joinForumPost(chatId, true);
    }
    if (!this.isCurrentAccount(accountId, generation)) throw new Error("Die aktive Anmeldung hat sich geändert.");
    this.deps.events.emitChats();
    await this.pollNow(chatId);
  }

  async rejectInvite(chatId: number): Promise<{ refreshed: boolean }> {
    if (this.chatActions === null)
      throw new Error("No active account to reject an invitation");
    const result = await this.chatActions.rejectInvite(chatId);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  /**
   * Leaves a chat. In a strict chat `ChatActions.leaveChat` posts the `left` event directly
   * (not through the outbox) before it calls `leavechat`, so the membership interval closes in
   * the log first.
   */
  async leaveChat(chatId: number): Promise<{ refreshed: boolean }> {
    if (this.chatActions === null)
      throw new Error("No active account to leave a chat");
    const result = await this.chatActions.leaveChat(chatId);
    await this.rememberLeft(chatId);
    if (result.refreshed) this.deps.events.emitChats();
    return result;
  }

  /** Deletes an owned chat remotely, or leaves a joined chat, then removes local chat data. */
  async deleteChat(chatId: number): Promise<void> {
    const storage = this.storage;
    const actions = this.chatActions;
    const api = this.syncApi;
    const accountId = this.currentAccountId;
    const generation = this.generation;
    if (storage === null || actions === null || api === null || accountId === null)
      throw new Error("No active account to delete a chat");
    if (!Number.isSafeInteger(chatId) || chatId <= 0)
      throw new Error("Ungültige Chat-ID.");
    if (this.deletingChats.has(chatId)) throw new Error("Der Chat wird bereits gelöscht.");
    this.deletingChats.add(chatId);
    try {
      await Promise.allSettled([...(this.pendingEnqueues.get(chatId) ?? [])]);
      const chat = await storage.chats.get(chatId);
      if (!chat) return;
      if ((await storage.outbox.listByChat(chatId)).length > 0) throw new PendingOutboxError();
      if (!this.isCurrentAccount(accountId, generation))
        throw new Error("Die aktive Anmeldung hat sich geändert.");

      if (!this.remotelyDeletedChats.has(chatId)) {
        let currentChat: Pick<ChatRow, "role" | "joined"> | undefined = chat;
        if (chat.role === "owner" || chat.joined) {
          try {
            currentChat = (await api.getChats()).find((entry) => entry.id === chatId);
          } catch (error) {
            if (error instanceof InvalidTokenError && this.isCurrentAccount(accountId, generation))
              this.deps.onInvalidToken?.();
            throw error;
          }
          if (!this.isCurrentAccount(accountId, generation))
            throw new Error("Die aktive Anmeldung hat sich geändert.");
        }
        if (currentChat?.role === "owner") {
          await actions.deleteChat(chatId);
          if (!this.isCurrentAccount(accountId, generation))
            throw new Error("Die aktive Anmeldung hat sich geändert.");
          this.remotelyDeletedChats.add(chatId);
        } else if (currentChat?.joined) {
          await actions.leaveChat(chatId);
          if (!this.isCurrentAccount(accountId, generation))
            throw new Error("Die aktive Anmeldung hat sich geändert.");
          this.remotelyDeletedChats.add(chatId);
        }
      }

      if (!this.isCurrentAccount(accountId, generation))
        throw new Error("Die aktive Anmeldung hat sich geändert.");
      try {
        if ((await storage.outbox.listByChat(chatId)).length > 0) throw new PendingOutboxError();
        await storage.chats.purge(chatId);
      } catch (error) {
        if (error instanceof PendingOutboxError) throw error;
        if (this.remotelyDeletedChats.has(chatId)) {
          console.warn("Local chat deletion failed after the server action.", error);
          throw new ChatDeletionIncompleteError();
        }
        throw error;
      }
      this.remotelyDeletedChats.delete(chatId);
      this.syncService?.invalidateChatSnapshot();
      this.deps.events.emitChats();
      this.deps.events.emitMessages(chatId);
      this.deps.events.emitOutbox(chatId);
      this.deps.events.emitChatData(chatId);
    } finally {
      this.deletingChats.delete(chatId);
    }
  }

  /**
   * Marks a chat as left on this device (chat setting `left`, ADR-006 class C), so the chat list
   * keeps showing it read-only until the user deletes it. The server answer alone is not enough:
   * a left public chat comes back from `getchats` with `joined: false`, like any public chat.
   * A failed write only loses that marker; the leave itself already succeeded.
   */
  private async rememberLeft(chatId: number): Promise<void> {
    const storage = this.storage;
    if (storage === null) return;
    try {
      const now = this.deps.now();
      await storage.chatSettings.set(chatId, "left", JSON.stringify({ at: now }), now);
      this.deps.events.emitChatData(chatId);
    } catch (error) {
      console.warn("Remembering a left chat failed.", error);
    }
  }

  /**
   * Enqueues one envelope event for the active account and immediately kicks off a send attempt.
   * The event id becomes the outbox `clientMessageId`, so a retry posts the same text. Throws
   * (plain `Error`) when there is no active account storage yet, or when the event is invalid.
   */
  async enqueueEvent(chatId: number, event: NewEnvelopeEvent, attachments?: OutgoingAttachments | string): Promise<void> {
    if (this.outboxService === null) {
      throw new Error("No active account to enqueue an event into");
    }
    await this.enqueueToOutbox(this.outboxService, chatId, event, attachments);
    this.deps.events.emitOutbox(chatId);
    this.flushOutbox(chatId);
  }

  private async enqueueToOutbox(
    service: OutboxService,
    chatId: number,
    event: NewEnvelopeEvent,
    attachments?: OutgoingAttachments | string,
    eventId?: string,
  ): Promise<string> {
    if (this.deletingChats.has(chatId))
      throw new Error("Der Chat wird gerade gelöscht.");
    const pending = this.pendingEnqueues.get(chatId) ?? new Set<Promise<string>>();
    this.pendingEnqueues.set(chatId, pending);
    const write = service.enqueueEvent(chatId, event, attachments, eventId);
    pending.add(write);
    try {
      return await write;
    } finally {
      pending.delete(write);
      if (pending.size === 0) this.pendingEnqueues.delete(chatId);
    }
  }

  private async enqueueConfirmedBody(chatId: number, text: string): Promise<void> {
    const service = this.outboxService;
    const storage = this.storage;
    const accountId = this.currentAccountId;
    const generation = this.generation;
    if (service === null || storage === null || accountId === null) throw new Error("Keine aktive Anmeldung.");
    if (this.deps.isAccessBlocked?.()) throw new Error("Zugriff verweigert.");
    const eventId = this.deps.newId();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error("Der Server ist nicht erreichbar. Bitte prüfe deine Verbindung.")), 30_000);
      const finish = (error: unknown | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.deliveryWaiters.delete(chatId);
        if (error === null) resolve();
        else reject(error);
      };
      this.deliveryWaiters.set(chatId, { eventId, finish });
      void (async () => {
        const rows = await storage.outbox.listByChat(chatId);
        if (settled || !this.isCurrentAccount(accountId, generation))
          throw new Error("Die aktive Anmeldung hat sich geändert.");
        if (rows.some((row) => row.status === "failed"))
          throw new Error("Der Beitritt konnte nicht gesendet werden.");
        await this.enqueueToOutbox(service, chatId, { type: "message", payload: { text } }, undefined, eventId);
        if (this.outboxService !== service) throw new Error("Die aktive Anmeldung hat sich geändert.");
        this.deps.events.emitOutbox(chatId);
        this.flushOutbox(chatId);
      })().catch(finish);
    });
  }

  private cancelDeliveryWaiters(): void {
    for (const waiter of this.deliveryWaiters.values())
      waiter.finish(new Error("Die aktive Anmeldung hat sich geändert."));
  }

  async getPhoto(photoId: string): Promise<BinaryResultLike> {
    if (this.syncApi === null) throw new Error("No active account");
    return this.syncApi.getPhoto(photoId);
  }

  /**
   * Fires an immediate outbox drain. Fire-and-forget: callers must not await this. `chatId` is
   * accepted for a future chat-scoped drain; `OutboxService.drain()` currently processes every
   * due row across all chats regardless, so the parameter has no effect yet.
   */
  flushOutbox(chatId?: number): void {
    void chatId;
    if (this.outboxService === null || this.outboxDrainState === null) return;
    this.outboxDrainState.dirty = true;
    void this.runOutboxDrain(this.generation);
  }

  async discardOutboxMessage(clientMessageId: string): Promise<boolean> {
    if (this.outboxService === null) return false;
    const discarded = await this.outboxService.discard(clientMessageId);
    if (discarded) this.flushOutbox();
    return discarded;
  }

  /**
   * Edits one unsent message of a chat (ADR-007 section 5) and republishes the outbox of that
   * chat. No flush: the row is not due again, and a row that is being sent is reported as busy.
   * Throws when there is no active account.
   */
  async updatePendingMessage(
    chatId: number,
    clientMessageId: string,
    text: string,
  ): Promise<"updated" | "busy" | "gone"> {
    if (this.outboxService === null) {
      throw new Error("No active account to update a message in");
    }
    const result = await this.outboxService.updatePendingMessage(chatId, clientMessageId, text);
    this.deps.events.emitOutbox(chatId);
    return result;
  }

  // ---- session / foreground transitions --------------------------------------------------

  private async handleSessionChange(): Promise<void> {
    if (this.stopped) return;
    const state = this.deps.session.getState();
    const nextAccountId =
      state.status === "signed_in" && state.account ? state.account.id : null;
    if (nextAccountId === this.currentAccountId) return;

    this.generation += 1;
    this.cancelDeliveryWaiters();
    const generation = this.generation;
    this.clearTimer();
    const previousService = this.syncService;
    const previousOutboxService = this.outboxService;
    const previousProjectionService = this.projectionService;
    const previousStorage = this.storage;
    this.syncService = null;
    this.outboxService = null;
    this.projectionService = null;
    this.outboxDrainState = null;
    this.projectionScan = null;
    this.chatActions = null;
    this.storage = null;
    this.healedJoinedChats = new Set<number>();
    this.forumScoreQueue = emptyForumScoreQueue();
    this.remotelyDeletedChats.clear();
    this.currentAccountId = nextAccountId;
    this.resetStatus();
    // The memo is keyed by chat id and self userid, but a new account must never read the
    // previous account's projections.
    projectionMemo.clear();

    if (previousService !== null) previousService.dispose();
    if (previousOutboxService !== null) previousOutboxService.dispose();
    if (previousProjectionService !== null) previousProjectionService.dispose();
    if (previousStorage !== null) {
      try {
        await previousStorage.close();
      } catch {
        // Closing a discarded account's storage is best-effort; it is no longer active.
      }
    }
    if (this.stopped || generation !== this.generation) return; // superseded while closing
    if (nextAccountId === null) return;

    if (this.deps.cleanupQrLobbies !== undefined) {
      void this.deps.cleanupQrLobbies().catch((error) => {
        // Orphan cleanup is best-effort; normal account startup and sync must continue.
        console.warn("QR lobby orphan cleanup failed.", error);
      });
    }

    if (this.deps.foreground.isForeground()) {
      void this.runTickAndReschedule(generation);
    } else {
      void this.tryOpen(generation);
    }
  }

  private handleForegroundChange(): void {
    if (this.stopped || this.currentAccountId === null) return;
    this.clearTimer();
    if (this.deps.foreground.isForeground()) {
      void this.runTickAndReschedule(this.generation);
    }
    // Going to background: the timer is already cleared above; the service/storage stay open.
  }

  // ---- cycle loop --------------------------------------------------------------------------

  private scheduleNext(generation: number, delayMs: number): void {
    if (this.stopped || generation !== this.generation) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runTickAndReschedule(generation);
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async runTickAndReschedule(generation: number): Promise<void> {
    if (this.stopped || generation !== this.generation) return;
    if (!this.deps.foreground.isForeground()) return;
    if (this.inFlight) return; // a tick is already running; it reschedules itself when done
    this.inFlight = true;
    try {
      await this.tick(generation);
    } catch {
      // An unexpected tick error must not terminate the timer loop; it is retried on the next tick.
    } finally {
      this.inFlight = false;
    }
    if (this.stopped || generation !== this.generation) return;
    if (!this.deps.foreground.isForeground()) return; // became background while the tick ran
    this.scheduleNext(generation, this.intervalMs);
  }

  private async tick(generation: number): Promise<void> {
    if (this.syncService === null) {
      const opened = await this.tryOpen(generation);
      if (!opened) return;
    }
    if (
      this.stopped ||
      generation !== this.generation ||
      this.syncService === null
    )
      return;
    const opts: CycleOptions = {};
    if (this.openChatId !== null) opts.openChatId = this.openChatId;
    let result: CycleResult;
    try {
      result = await this.syncService.runCycle(opts);
    } catch (error) {
      await this.runOutboxDrain(generation);
      throw error;
    }
    if (this.stopped || generation !== this.generation) return;
    this.applyCycleResult(result);
    if (result.status === "ok") {
      void this.deps.refreshSharedImages?.().catch(() => {
        // A separate Main-Chat read may fail; the next regular sync retries it.
      });
      // The outbox is drained alongside an ok sync cycle, not alongside token/offline/aborted results.
      await this.runOutboxDrain(generation);
      await this.healJoinedEvents(generation, result);
      try {
        await this.pollForumScore(generation);
      } catch (error) {
        if (generation === this.generation) {
          console.warn("Loading forum score queue failed.", error);
          this.setStatus("storage_error");
        }
      }
    }
  }

  private async pollForumScore(generation: number): Promise<void> {
    const storage = this.storage;
    const service = this.syncService;
    const feedId = this.openChatId;
    const session = this.deps.session.getState();
    if (storage === null || service === null || feedId === null ||
        session.status !== "signed_in" || session.account === undefined ||
        this.deps.isAccessBlocked?.()) return;
    const isStillOpen = () => !this.stopped && generation === this.generation &&
      this.openChatId === feedId && this.deps.foreground.isForeground();
    const [feed, chats] = await Promise.all([storage.chats.get(feedId), storage.chats.list()]);
    if (!isStillOpen()) return;
    if (feed === null || !feed.joined || feed.missingSince !== null || feed.goneAt !== null ||
        chatHeaderOf(feed)?.kind !== "forum") return;
    const [members, rows] = await Promise.all([
      storage.chats.listMembers(feedId), storage.messages.listAll(feedId),
    ]);
    if (!isStillOpen()) return;
    const selfUserid = session.account.userid;
    const projection = projectChatMemoized({
      chat: feed, members, rows, selfUserid,
      input: toProjectionInput({ chat: feed, members, rows, selfUserid, postChats: postChatsOf(chats) }),
    });
    const postIds = new Set(projection.forumPosts.map((post) => post.chat));
    const postChats = chats.filter((chat) => postIds.has(chat.id) && chat.visibility === "public" &&
      chat.missingSince === null && chat.goneAt === null && chatHeaderOf(chat)?.kind === "forum-post");
    const [globalSetting, posts] = await Promise.all([
      storage.accountSettings.get(FORUM_SCORE_POLL),
      Promise.all(postChats.map(async (chat) => {
        const setting = await storage.chatSettings.get(chat.id, FORUM_SCORE_POLL);
        const last = Math.max(chat.lastPolledAt ?? -Infinity, scorePollTime(setting) ?? -Infinity);
        return { id: chat.id, lastPolledAt: last === -Infinity ? null : last };
      })),
    ]);
    if (!isStillOpen()) return;
    const lastGlobal = Math.max(this.forumScoreQueue.lastPostPollAt ?? -Infinity,
      scorePollTime(globalSetting) ?? -Infinity);
    const queue = { ...this.forumScoreQueue, lastPostPollAt: lastGlobal === -Infinity ? null : lastGlobal };
    const next = nextForumScorePoll(queue, feedId, posts, this.deps.now());
    this.forumScoreQueue = next.state;
    if (next.chatId === null || !isStillOpen()) return;
    const chatId = next.chatId;
    let started = false;
    const recordAttempt = async () => {
      const now = this.deps.now();
      try {
        await storage.accountSettings.set(FORUM_SCORE_POLL, JSON.stringify(now), now);
        await storage.chatSettings.set(chatId, FORUM_SCORE_POLL, JSON.stringify(now), now);
      } catch (error) {
        console.warn("Saving forum score polling time failed.", error);
        throw new ForumScoreStorageError();
      }
    };
    try {
      const result = await service.pollForumScore(chatId, isStillOpen, async () => {
        await recordAttempt();
        started = true;
      });
      if (!isStillOpen()) return;
      if (result.status === "ok" || result.status === "reset") {
        this.deps.events.emitMessages(chatId);
        this.projectAfterPoll(chatId, result);
      }
    } catch (error) {
      if (!isStillOpen()) return;
      if (error instanceof AccessDeniedError) this.setStatus("access_denied");
      else if (error instanceof InvalidTokenError) this.setStatus("invalid_token");
      else if (error instanceof ForumScoreStorageError) this.setStatus("storage_error");
      else if (this.deps.isNetworkError(error)) this.setStatus("offline");
      else console.warn("Forum score poll failed.", error);
    } finally {
      if (started && generation === this.generation) {
        const finishedAt = this.deps.now();
        const lastAttemptAt = new Map(this.forumScoreQueue.lastAttemptAt);
        lastAttemptAt.set(chatId, finishedAt);
        this.forumScoreQueue = { ...this.forumScoreQueue, lastAttemptAt, lastPostPollAt: finishedAt };
        try {
          await recordAttempt();
        } catch {
          if (generation === this.generation) this.setStatus("storage_error");
        }
      }
    }
  }

  /**
   * Enqueues a missing `joined` event once per chat and account session (ADR-007 section 5).
   * Only chats that are joined, known, not gone, strict, and were polled at least once are
   * considered: a chat that was never polled has no complete log yet, so its projection could
   * report a missing interval that the next poll fills in. Errors are swallowed per chat — the
   * heal is a repair, never a reason to fail a cycle.
   */
  private async healJoinedEvents(
    generation: number,
    result: Extract<CycleResult, { status: "ok" }>,
  ): Promise<void> {
    const storage = this.storage;
    const outboxService = this.outboxService;
    if (storage === null || outboxService === null) return;
    const state = this.deps.session.getState();
    if (state.status !== "signed_in" || state.account === undefined) return;
    const selfUserid = state.account.userid;
    const polled = new Set(result.polled.map((entry) => entry.chatId));
    const gone = new Set(result.gone);
    let chats: ChatRow[];
    try {
      chats = await storage.chats.list();
    } catch {
      return;
    }
    for (const chat of chats) {
      if (!chat.joined) continue;
      if (this.stopped || generation !== this.generation) return;
      if (this.storage !== storage || this.outboxService !== outboxService) return;
      if (!polled.has(chat.id)) continue;
      if (gone.has(chat.id)) continue;
      if (chat.missingSince !== null || chat.goneAt !== null) continue;
      if (chat.lastPolledAt === null) continue;
      if (this.healedJoinedChats.has(chat.id)) continue;
      this.healedJoinedChats.add(chat.id);
      try {
        const [members, rows, outbox] = await Promise.all([
          storage.chats.listMembers(chat.id),
          storage.messages.listAll(chat.id),
          storage.outbox.listByChat(chat.id),
        ]);
        if (this.stopped || generation !== this.generation) return;
        const projection = projectChatMemoized({
          chat,
          members,
          rows,
          selfUserid,
          input: toProjectionInput({ chat, members, rows, selfUserid }),
        });
        if (this.deletingChats.has(chat.id) || !needsJoinedEvent({ projection, selfUserid, outbox })) continue;
        await this.enqueueToOutbox(outboxService, chat.id, {
          type: "joined",
          payload: {},
        });
        this.deps.events.emitOutbox(chat.id);
        this.flushOutbox(chat.id);
      } catch {
        // A single chat must not break the heal of the others; the next session retries it.
      }
    }
  }

  private async runOutboxDrain(generation: number): Promise<void> {
    if (this.stopped || generation !== this.generation) return;
    const service = this.outboxService;
    const state = this.outboxDrainState;
    if (service === null || state === null) return;
    if (generation !== this.generation || this.outboxService !== service) return;
    if (state.inFlight) {
      state.dirty = true;
      return;
    }
    state.inFlight = true;
    try {
      do {
        if (
          this.stopped ||
          generation !== this.generation ||
          this.outboxService !== service ||
          this.outboxDrainState !== state
        )
          return;
        state.dirty = false;
        try {
          await service.drain();
        } catch {
          // `drain()` writes ordinary send failures as 'failed' rows and never throws for them;
          // only a genuinely unexpected storage error reaches here. Swallow it so a broken outbox
          // never blocks chat polling — the next tick or flushOutbox() call retries.
        }
      } while (state.dirty);
    } finally {
      state.inFlight = false;
    }
  }

  private async tryOpen(generation: number): Promise<boolean> {
    const accountId = this.currentAccountId;
    if (accountId === null || this.stopped || generation !== this.generation)
      return false;
    const state = this.deps.session.getState();
    if (
      state.status !== "signed_in" ||
      state.server === undefined ||
      state.account === undefined
    ) return false;
    let storage: AccountStorage | null = null;
    try {
      storage = await this.deps.openAccountStorage(accountId);
      if (this.stopped || generation !== this.generation) {
        await storage.close().catch(() => {
          // Superseded while opening: discard this handle; the next open starts clean.
        });
        return false;
      }
      const accountStorage = storage;
      const api = this.deps.createSyncApi(state.server);
      this.syncApi = api;
      const chatActionsApi = this.deps.createChatActionsApi();
      const serviceDeps: SyncDeps = {
        api,
        storage,
        now: this.deps.now,
        isCurrent: () => this.isCurrentAccount(accountId, generation),
        isNetworkError: this.deps.isNetworkError,
        onInvalidToken: this.deps.onInvalidToken,
        chatActions: this.deps.enableSystemChats === false ? undefined : chatActionsApi,
      };
      if (this.deps.syncConfig !== undefined)
        serviceDeps.config = this.deps.syncConfig;
      const syncService = new SyncService(serviceDeps);

      const outboxDeps: OutboxDeps = {
        api,
        storage,
        now: this.deps.now,
        isCurrent: () => this.isCurrentAccount(accountId, generation),
        isNetworkError: this.deps.isNetworkError,
        isAccessBlocked: this.deps.isAccessBlocked,
        onInvalidToken: this.deps.onInvalidToken,
        onDelivery: (chatId, eventId, error) => {
          const waiter = this.deliveryWaiters.get(chatId);
          if (waiter !== undefined && (error !== null || eventId === waiter.eventId))
            waiter.finish(error);
        },
        newId: this.deps.newId,
        onRowChanged: (chatId, reason) => {
          if (reason !== "sent") this.deps.events.emitOutbox(chatId);
        },
        onChatGone: async (chatId) => {
          if (!this.isCurrentAccount(accountId, generation)) return;
          const marked = await accountStorage.chats.markGone(chatId, this.deps.now());
          if (marked && this.isCurrentAccount(accountId, generation))
            this.deps.events.emitChats();
        },
        // Shrinks the gap between the optimistic row disappearing and the real message showing
        // up: instead of waiting for the next ~5s cycle, poll this one chat right away. Reuses
        // `pollNow`, which already serializes with cycle polls of the same chat and only emits
        // `emitMessages` when something was actually inserted. Fire-and-forget: a slow or
        // failing poll must not delay draining the next outbox row.
        onSent: (chatId) => {
          void (async () => {
            if (!this.isCurrentAccount(accountId, generation)) return;
            let result: PollResult;
            try {
              result = await syncService.pollNow(chatId);
            } catch {
              result = { status: "aborted" };
            }
            if (!this.isCurrentAccount(accountId, generation)) return;
            if (
              (result.status === "ok" || result.status === "reset") &&
              result.inserted > 0
            ) {
              this.deps.events.emitMessages(chatId);
            }
            this.projectAfterPoll(chatId, result);
            this.deps.events.emitOutbox(chatId);
          })();
        },
      };
      const outboxService = new OutboxService(outboxDeps);
      serviceDeps.enqueueJoined = async (chatId) => {
        await this.enqueueToOutbox(outboxService, chatId, { type: "joined", payload: {} });
        this.deps.events.emitOutbox(chatId);
        this.flushOutbox(chatId);
      };
      const projectionService = new ProjectionService({
        storage,
        selfUserid: state.account.userid,
        now: this.deps.now,
        isCurrent: () => this.isCurrentAccount(accountId, generation),
        // The chat list and the account-wide search read the projection tables; a finished
        // rebuild must reach them without waiting for an unrelated event.
        onRebuilt: (chatId) => this.deps.events.emitChatData(chatId),
      });
      const chatActions = new ChatActions({
        api: chatActionsApi,
        refreshChats: async () => {
          const result = await syncService.refreshChats();
          if (result === "updated") this.deps.events.emitChats();
          return result;
        },
        onInvalidToken: this.deps.onInvalidToken,
        readChatName: async (chatId) => {
          const chat = await accountStorage.chats.get(chatId);
          return chat === null ? null : chat.name;
        },
        enqueueJoined: async (chatId) => {
          await this.enqueueToOutbox(outboxService, chatId, { type: "joined", payload: {} });
          this.deps.events.emitOutbox(chatId);
          this.flushOutbox(chatId);
        },
        hasOutboxRows: async (chatId) => {
          const rows = await accountStorage.outbox.listByChat(chatId);
          return rows.length > 0;
        },
        newId: this.deps.newId,
      });
      // Recovers rows left 'sending' by a crash mid-send. Treated the same as a failed storage
      // open on failure: discard everything constructed so far and retry on the next tick.
      await outboxService.init();
      if (this.stopped || generation !== this.generation) {
        outboxService.dispose();
        syncService.dispose();
        await storage.close().catch(() => {
          // Superseded while initializing the outbox: discard cleanly.
        });
        return false;
      }

      const chats = await storage.chats.list();
      if (!this.isCurrentAccount(accountId, generation)) {
        await storage.close().catch(() => {
          // Superseded during the repair scan: discard this handle.
        });
        return false;
      }
      for (const chat of chats) {
        if (!this.isCurrentAccount(accountId, generation)) break;
        if (!chat.joined) continue;
        const [newest] = await storage.messages.listPage(chat.id, { limit: 1 });
        if (!this.isCurrentAccount(accountId, generation)) break;
        if (
          newest !== undefined &&
          newest.sentAt === null &&
          newest.serverTime !== null &&
          parseServerTime(newest.serverTime) !== null
        ) {
          await storage.messages.resetChat(chat.id);
          if (!this.isCurrentAccount(accountId, generation)) break;
          this.deps.events.emitMessages(chat.id);
        }
      }

      this.storage = storage;
      this.syncService = syncService;
      this.outboxService = outboxService;
      this.projectionService = projectionService;
      this.chatActions = chatActions;
      this.outboxDrainState = { inFlight: false, dirty: false };
      this.projectionScan = { inFlight: false, dirty: false };
      // Account open: a strict chat whose state row is missing or was written by an older
      // PROJECTION_VERSION is rebuilt now, so the tables are filled without waiting for a poll.
      void this.runProjectionScan(generation);
      return true;
    } catch {
      if (storage !== null) {
        await storage.close().catch(() => {
          // Best-effort cleanup after a failed open/init; nothing was assigned yet.
        });
      }
      if (this.stopped || generation !== this.generation) return false;
      // Opening storage, building the sync api, or initializing the outbox failed; keep the
      // scheduler alive and retry later (next interval tick while foreground, or the next
      // foreground transition).
      this.setStatus("storage_error");
      return false;
    }
  }

  private isCurrentAccount(accountId: string, generation: number): boolean {
    return (
      !this.stopped &&
      generation === this.generation &&
      this.currentAccountId === accountId
    );
  }

  private applyCycleResult(result: CycleResult): void {
    this.setStatus(result.status);
    if (result.status !== "ok") return;
    if (result.chats === "updated" || result.gone.length > 0)
      this.deps.events.emitChats();
    for (const entry of result.polled) {
      const pollResult = entry.result;
      if (
        (pollResult.status === "ok" || pollResult.status === "reset") &&
        pollResult.inserted > 0
      ) {
        this.deps.events.emitMessages(entry.chatId);
      }
      this.projectAfterPoll(entry.chatId, pollResult);
    }
  }

  // ---- projection triggers -------------------------------------------------------------------

  /** Schedules a rebuild after a poll that stored new rows (`reset` always inserts rows). */
  private projectAfterPoll(chatId: number, result: PollResult): void {
    if (result.status !== "ok" && result.status !== "reset") return;
    if (result.inserted === 0) return;
    this.projectionService?.schedule(chatId);
  }

  /**
   * Schedules a rebuild for every joined strict chat whose projection state is missing, was
   * written by an older `PROJECTION_VERSION`, or no longer matches the current member list.
   * Runs once per account open and on every chat-list update. Overlapping requests are folded
   * into one repeat run. Errors are swallowed per chat: a stale projection is repaired by the
   * next trigger, never a reason to fail a cycle.
   */
  private async runProjectionScan(generation: number): Promise<void> {
    if (this.stopped || generation !== this.generation) return;
    const state = this.projectionScan;
    if (state === null) return;
    if (state.inFlight) {
      state.dirty = true;
      return;
    }
    state.inFlight = true;
    try {
      do {
        if (this.stopped || generation !== this.generation) return;
        if (this.projectionScan !== state) return;
        state.dirty = false;
        await this.scanStaleChats(generation);
      } while (state.dirty);
    } finally {
      state.inFlight = false;
    }
  }

  private async scanStaleChats(generation: number): Promise<void> {
    const storage = this.storage;
    const projectionService = this.projectionService;
    if (storage === null || projectionService === null) return;
    let chats: ChatRow[];
    try {
      chats = await storage.chats.list();
    } catch {
      return;
    }
    for (const chat of chats) {
      if (!chat.joined) continue;
      if (this.stopped || generation !== this.generation) return;
      if (this.storage !== storage || this.projectionService !== projectionService)
        return;
      try {
        const [members, state] = await Promise.all([
          storage.chats.listMembers(chat.id),
          storage.chatProjections.get(chat.id),
        ]);
        if (
          state !== null &&
          state.version === PROJECTION_VERSION &&
          state.membersKey === projectionMembersKey(
            members,
            chatHeaderOf(chat)?.kind === "forum" ? postChatsOf(chats) : undefined,
          )
        )
          continue;
        projectionService.schedule(chat.id);
      } catch {
        // A single chat must not break the scan; the next chat-list update retries it.
      }
    }
  }

  // ---- status pub/sub ------------------------------------------------------------------------

  private setStatus(status: SyncRuntimeStatusValue): void {
    this.statusSnapshot = { status, lastAttemptAt: this.deps.now() };
    this.notifyStatus();
  }

  private resetStatus(): void {
    this.statusSnapshot = { status: "none", lastAttemptAt: null };
    this.notifyStatus();
  }

  private notifyStatus(): void {
    for (const listener of [...this.statusListeners]) listener();
  }
}
