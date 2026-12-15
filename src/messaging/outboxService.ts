import type { NewEnvelopeEvent } from "../envelope";
import { buildEventText, decodeText, validateEvent } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { OutboxRow } from "../storage/types";
import {
  AccessDeniedError,
  ChatNotFoundError,
  InvalidTokenError,
} from "./errors";
import type { SyncApi } from "./ports";
import type { OutgoingAttachments } from "./messageAttachments";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export type OutboxDeps = {
  api: SyncApi;
  storage: Pick<AccountStorage, "outbox">;
  now: () => number;
  /** False once the account this service belongs to is no longer the active one. */
  isCurrent: () => boolean;
  /** Keeps the service free of `src/api` imports, same as `SyncDeps.isNetworkError`. */
  isNetworkError: (error: unknown) => boolean;
  isAccessBlocked?: () => boolean;
  onInvalidToken?: () => void;
  /** Generates the event id of a newly enqueued event. Never `Date.now()`/random inside this class. */
  newId: () => string;
  /**
   * Called synchronously whenever `drain()` sends or newly fails a row, or a row is changed, with
   * the affected chat id. Lets the caller republish a local-storage-changed event.
   */
  onRowChanged?: (
    chatId: number,
    reason: "sent" | "failed" | "discarded" | "updated",
  ) => void;
  /** Reports the result of an individual delivery attempt. */
  onDelivery?: (chatId: number, eventId: string, error: unknown | null) => void;
  /** Called after a post fails because the server reports that the chat does not exist. */
  onChatGone?: (chatId: number) => void | Promise<void>;
  /**
   * Called synchronously right after a row was successfully posted and removed from the outbox.
   * Lets the caller poll that chat at once, so the real row replaces the pending overlay sooner.
   */
  onSent?: (chatId: number) => void;
  /** Reserved for a future retry cap; unlimited for now: a row keeps retrying until it is sent. */
  maxAttempts?: number;
  /** Linear backoff base, in ms. */
  baseRetryDelayMs?: number;
  /** Linear backoff cap, in ms. */
  maxRetryDelayMs?: number;
};

const DEFAULT_BASE_RETRY_DELAY_MS = 2000;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
/** Maximum length of one message text, in UTF-16 units (envelope spec section 4). */
const MAX_MESSAGE_LENGTH = 8000;

/**
 * Drains the local outbox: sends due rows to the server one at a time and resolves each row's
 * local state (removed on success, 'failed' with backoff otherwise). Every row is an envelope
 * event (ADR-011). Every write that follows an await is preceded by an `isCurrent()` check, so a
 * superseded account never has its storage touched after the fact.
 */
export class OutboxService {
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private disposed = false;

  constructor(private readonly deps: OutboxDeps) {
    this.baseRetryDelayMs = deps.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
    this.maxRetryDelayMs = deps.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  }

  /** Recovers from a crash mid-send. Call once per open, before the first `drain()`. */
  async init(): Promise<void> {
    await this.deps.storage.outbox.resetStuckSending();
  }

  /**
   * Validates and enqueues one envelope event (envelope spec section 5). The event id is the
   * outbox `clientMessageId`, so a retry posts the same text and the projection dedups it. An
   * invalid event throws before anything is stored. Returns the event id.
   */
  async enqueueEvent(
    chatId: number,
    event: NewEnvelopeEvent,
    attachments?: OutgoingAttachments | string,
    eventId?: string,
  ): Promise<string> {
    const id = eventId ?? this.deps.newId();
    const text = buildEventText(id, event);
    await this.deps.storage.outbox.enqueue(
      {
        chatId,
        text,
        important: false,
        photoUri: typeof attachments === "string" ? attachments : attachments?.photo ?? null,
        fileUri: typeof attachments === "string" ? null : attachments?.file ?? null,
        position: null,
      },
      id,
      this.deps.now(),
    );
    return id;
  }

  /** Sends every due row, oldest first, one at a time. Never throws for ordinary send failures. */
  async drain(): Promise<void> {
    if (!this.alive() || this.deps.isAccessBlocked?.()) return;
    const due = await this.deps.storage.outbox.listDue(this.deps.now());
    const blockedChatIds = new Set(
      await this.deps.storage.outbox.listBlockedChatIds(this.deps.now()),
    );
    const failedInDrain = new Set<number>();
    for (const row of due) {
      if (!this.alive()) return; // discard the remaining rows without writing
      if (blockedChatIds.has(row.chatId) || failedInDrain.has(row.chatId)) continue;
      const stop = await this.sendOne(row);
      if (stop.failedInDrain) failedInDrain.add(row.chatId);
      if (stop.stop) return;
    }
  }

  /** Removes a failed/pending row, but leaves a currently sending row untouched. */
  async discard(clientMessageId: string): Promise<boolean> {
    const removed = await this.deps.storage.outbox.discard(clientMessageId);
    if (removed === null) return false;
    this.notifyRowChanged(removed.chatId, "discarded");
    return true;
  }

  /**
   * Edits one unsent message of a chat (ADR-008). The stored `message` event keeps its id (the
   * outbox `clientMessageId`) and the rest of its payload, e.g. `replyTo`; only the text is
   * replaced.
   *
   * `"busy"` means the row is being sent right now, `"gone"` that it no longer exists. Throws for
   * empty or over-long text and for a stored row that is not the `message` event of
   * `clientMessageId`.
   */
  async updatePendingMessage(
    chatId: number,
    clientMessageId: string,
    text: string,
  ): Promise<"updated" | "busy" | "gone"> {
    const rows = await this.deps.storage.outbox.listByChat(chatId);
    const row = rows.find((entry) => entry.clientMessageId === clientMessageId);
    if (row === undefined) return "gone";
    if (row.status === "sending") return "busy";

    const trimmed = text.trim();
    if (trimmed.length === 0) throw new Error("Message text must not be empty");
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw new Error(`Message text is longer than ${MAX_MESSAGE_LENGTH} characters`);
    }

    const decoded = decodeText(row.text ?? "");
    if (!decoded.ok) throw new Error("Stored outbox row is not an envelope event");
    const validated = validateEvent(decoded.event);
    if (!validated.ok || !validated.known) {
      throw new Error("Stored outbox row is not a valid envelope event");
    }
    const event = validated.event;
    if (event.type !== "message" || event.id !== clientMessageId) {
      throw new Error("Stored outbox row is not the message event of this id");
    }
    const nextText = buildEventText(clientMessageId, {
      type: "message",
      payload: { ...event.payload, text: trimmed },
    });

    const updated = await this.deps.storage.outbox.updateText(clientMessageId, nextText);
    if (updated === null) {
      const stillThere = (await this.deps.storage.outbox.listByChat(chatId)).some(
        (entry) => entry.clientMessageId === clientMessageId,
      );
      return stillThere ? "busy" : "gone";
    }
    this.notifyRowChanged(updated.chatId, "updated");
    return "updated";
  }

  /** After this, no further writes; an in-flight `drain()` finishes without writing. */
  dispose(): void {
    this.disposed = true;
  }

  /** Returns true when draining must stop (an invalid token was reported). */
  private async sendOne(
    row: OutboxRow,
  ): Promise<{ stop: boolean; failedInDrain: boolean }> {
    const transitioned = await this.deps.storage.outbox.markSending(row.clientMessageId);
    if (!transitioned) return { stop: false, failedInDrain: false };
    if (!this.alive()) return { stop: false, failedInDrain: false };
    try {
      const decoded = decodeText(row.text ?? "");
      const validated = decoded.ok ? validateEvent(decoded.event) : null;
      const isAvatar = validated?.ok && validated.known && validated.event.type === "avatar";
      if (isAvatar && row.photoUri) {
        await this.deps.api.postMessage(row.chatId, row.text ?? "", row.important, row.photoUri);
      } else
      if (row.photoUri || row.fileUri) {
        await this.deps.api.postMessage(row.chatId, row.text ?? "", row.important, {
          photo: row.photoUri ?? undefined,
          file: row.fileUri ?? undefined,
        });
      } else {
        await this.deps.api.postMessage(row.chatId, row.text ?? "", row.important);
      }
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        this.notifyDelivery(row, error);
        if (this.alive()) this.deps.onInvalidToken?.();
        // The row stays 'sending'; it is recovered by the next resetStuckSending() on open.
        return { stop: true, failedInDrain: false };
      }
      if (!this.alive()) return { stop: false, failedInDrain: false };
      const accessDenied = error instanceof AccessDeniedError;
      const networkError = this.deps.isNetworkError(error);
      const chatGone = error instanceof ChatNotFoundError;
      let message: string;
      if (accessDenied) {
        message = "access_denied";
      } else if (networkError) {
        message = "offline";
      } else if (chatGone) {
        message = "chat_not_found";
      } else {
        message = describeError(error);
      }
      const attempts = row.attempts + 1;
      const delay = Math.min(attempts * this.baseRetryDelayMs, this.maxRetryDelayMs);
      await this.deps.storage.outbox.markFailed(
        row.clientMessageId,
        message,
        chatGone ? Number.MAX_SAFE_INTEGER : this.deps.now() + delay,
      );
      this.notifyRowChanged(row.chatId, "failed");
      this.notifyDelivery(row, error);
      if (chatGone && this.alive()) await this.deps.onChatGone?.(row.chatId);
      if (networkError || accessDenied) return { stop: true, failedInDrain: true };
      return { stop: false, failedInDrain: true };
    }

    if (!this.alive()) return { stop: false, failedInDrain: false };
    await this.deps.storage.outbox.remove(row.clientMessageId);
    this.notifyDelivery(row, null);
    this.notifyRowChanged(row.chatId, "sent");
    this.notifySent(row.chatId);
    return { stop: false, failedInDrain: false };
  }

  private notifyRowChanged(
    chatId: number,
    reason: "sent" | "failed" | "discarded" | "updated",
  ): void {
    try {
      this.deps.onRowChanged?.(chatId, reason);
    } catch {
      // Local UI callbacks must not change send success or failure bookkeeping.
    }
  }

  private notifySent(chatId: number): void {
    try {
      this.deps.onSent?.(chatId);
    } catch {
      // Poll callbacks must not turn a successful post into a resend.
    }
  }

  private notifyDelivery(row: OutboxRow, error: unknown | null): void {
    try {
      this.deps.onDelivery?.(row.chatId, row.clientMessageId, error);
    } catch (callbackError) {
      console.warn("Outbox delivery callback failed.", callbackError);
    }
  }

  private alive(): boolean {
    return !this.disposed && this.deps.isCurrent();
  }
}
