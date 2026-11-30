import { buildEventText, decodeText, validateEvent } from "../envelope";
import type { NewEnvelopeEvent } from "../envelope";
import type { AccountStorage } from "../storage/ports";
import type { OutboxRow } from "../storage/types";
import {
  AccessDeniedError,
  ChatNotFoundError,
  InvalidTokenError,
} from "./errors";
import type { SyncApi } from "./ports";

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
  /** Generates the local id for a newly enqueued row. Never `Date.now()`/random inside this class. */
  newId: () => string;
  /**
   * Called synchronously whenever `drain()` sends or newly fails a row, with the affected
   * chat id. Lets the caller republish a local-storage-changed event without changing
   * `drain()`'s `Promise<void>` return type; has no effect on retry behavior.
   */
  onRowChanged?: (
    chatId: number,
    reason: "sent" | "failed" | "discarded" | "updated",
  ) => void;
  /** Called after a post fails because the server reports that the chat does not exist. */
  onChatGone?: (chatId: number) => void | Promise<void>;
  /**
   * Called synchronously right after a row's message was successfully posted and removed from
   * the outbox (never on a send failure, never on a network/invalid-token failure). Lets the
   * caller trigger an immediate poll of that chat, so the real message (now visible via
   * `getmessages`) replaces the optimistic row with as little delay as possible instead of
   * waiting for the next scheduled sync cycle. No envelope/correlation is attempted — see the
   * dbml note on `outbox` — this only shortens the window during which neither the pending row
   * nor the real message is shown; it does not try to eliminate it.
   */
  onSent?: (chatId: number) => void;
  /**
   * Reserved for a future retry cap; unlimited (`Infinity`) for now, per #38's "automatisches
   * senden bei Reconnect" — a message keeps retrying until it is sent.
   */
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
 * local state (removed on success, 'failed' with backoff otherwise). Mirrors `SyncService`'s
 * `isCurrent()` discipline: every write that follows an await is preceded by a check, so a
 * superseded account never has its storage touched after the fact.
 */
export class OutboxService {
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private disposed = false;

  constructor(private readonly deps: OutboxDeps) {
    this.baseRetryDelayMs =
      deps.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
    this.maxRetryDelayMs = deps.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  }

  /** Recovers from a crash mid-send. Call once per open, before the first `drain()`. */
  async init(): Promise<void> {
    await this.deps.storage.outbox.resetStuckSending();
  }

  /** Validates and enqueues one text message. Rejects with a plain Error for empty text. */
  async enqueue(chatId: number, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new Error("Message text must not be empty");
    const clientMessageId = this.deps.newId();
    await this.deps.storage.outbox.enqueue(
      {
        chatId,
        text: trimmed,
        important: false,
        photoUri: null,
        fileUri: null,
        position: null,
      },
      clientMessageId,
      this.deps.now(),
    );
  }

  /**
   * Validates and enqueues one envelope event (ADR-007 section 5). The event id is the outbox
   * `clientMessageId`, so a retry posts the same text and the projection dedups it. An invalid
   * event throws before anything is stored. Returns the event id.
   */
  async enqueueEvent(chatId: number, event: NewEnvelopeEvent): Promise<string> {
    const id = this.deps.newId();
    const text = buildEventText(id, event);
    await this.deps.storage.outbox.enqueue(
      {
        chatId,
        text,
        important: false,
        photoUri: null,
        fileUri: null,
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
      if (blockedChatIds.has(row.chatId) || failedInDrain.has(row.chatId))
        continue;
      const stop = await this.sendOne(row);
      if (stop.failedInDrain) failedInDrain.add(row.chatId);
      if (stop.stop) return;
    }
  }

  /** Removes a failed/pending row, but leaves a currently sending row untouched. */
  async discard(clientMessageId: string): Promise<boolean> {
    const removed =
      await this.deps.storage.outbox.discard(clientMessageId);
    if (removed === null) return false;
    this.notifyRowChanged(removed.chatId, "discarded");
    return true;
  }

  /** Changes the text of a row that is not being sent right now. */
  async updateText(clientMessageId: string, text: string): Promise<boolean> {
    const updated =
      await this.deps.storage.outbox.updateText(clientMessageId, text);
    if (updated === null) return false;
    this.notifyRowChanged(updated.chatId, "updated");
    return true;
  }

  /**
   * Edits one unsent message of a chat (ADR-007 section 5). A foreign chat stores the trimmed
   * plain text. A strict chat keeps the stored event and replaces only its text, so the event id
   * (the outbox `clientMessageId`) and the rest of the payload, e.g. `replyTo`, survive.
   *
   * `"busy"` means the row is being sent right now, `"gone"` that it no longer exists. Throws for
   * empty text and for a stored row that is not the `message` event of `clientMessageId`.
   */
  async updatePendingMessage(
    chatId: number,
    clientMessageId: string,
    text: string,
    strict: boolean,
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

    let nextText = trimmed;
    if (strict) {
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
      nextText = buildEventText(clientMessageId, {
        type: "message",
        payload: { ...event.payload, text: trimmed },
      });
    }

    const updated = await this.deps.storage.outbox.updateText(
      clientMessageId,
      nextText,
    );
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
    const transitioned =
      await this.deps.storage.outbox.markSending(row.clientMessageId);
    if (!transitioned) return { stop: false, failedInDrain: false };
    if (!this.alive()) return { stop: false, failedInDrain: false };
    let postSucceeded = false;
    try {
      await this.deps.api.postMessage(
        row.chatId,
        row.text ?? "",
        row.important,
      );
      postSucceeded = true;
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        if (this.alive()) this.deps.onInvalidToken?.();
        // The row stays 'sending'; it is recovered by the next resetStuckSending() on open.
        return { stop: true, failedInDrain: false };
      }
      if (!this.alive())
        return { stop: false, failedInDrain: false }; // discard without writing markFailed()
      const accessDenied = error instanceof AccessDeniedError;
      const networkError = this.deps.isNetworkError(error);
      const chatGone = error instanceof ChatNotFoundError;
      const message = accessDenied
        ? "access_denied"
        : networkError
          ? "offline"
        : chatGone
          ? "chat_not_found"
          : describeError(error);
      const attempts = row.attempts + 1;
      const delay = Math.min(
        attempts * this.baseRetryDelayMs,
        this.maxRetryDelayMs,
      );
      await this.deps.storage.outbox.markFailed(
        row.clientMessageId,
        message,
        chatGone ? Number.MAX_SAFE_INTEGER : this.deps.now() + delay,
      );
      this.notifyRowChanged(row.chatId, "failed");
      if (chatGone && this.alive())
        await this.deps.onChatGone?.(row.chatId);
      if (networkError || accessDenied)
        return { stop: true, failedInDrain: true };
      return { stop: false, failedInDrain: true };
    }

    if (!postSucceeded) return { stop: false, failedInDrain: false };
    if (!this.alive()) return { stop: false, failedInDrain: false };
    await this.deps.storage.outbox.remove(row.clientMessageId);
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

  private alive(): boolean {
    return !this.disposed && this.deps.isCurrent();
  }
}
