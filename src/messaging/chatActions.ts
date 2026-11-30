import { buildEventText } from "../envelope";
import type { ChatActionsApi, ChatRefreshResult } from "./ports";
import {
  ChatActionRejectedError,
  InvalidTokenError,
  PendingOutboxError,
  StrictHeaderLostError,
  UpgradeNotAllowedError,
} from "./errors";
import { strictChatName, upgradeBlocker } from "./strictChat";
import type { ChatRow } from "../storage/types";

export type ChatActionResult = {
  chatId: number;
  refreshed: boolean;
};

export class InviteAfterCreateError extends Error {
  constructor(
    readonly chatId: number,
    readonly cause: unknown,
  ) {
    super("Invitation after chat creation failed");
    this.name = "InviteAfterCreateError";
  }
}

export type ChatActionsDeps = {
  api: ChatActionsApi;
  refreshChats: () => Promise<ChatRefreshResult>;
  onInvalidToken?: () => void;
  /** True while strict chats are enabled (`STRICT_CHATS_ENABLED`). */
  strictCreation: () => boolean;
  /** The stored server name of a chat, or null when the chat is unknown locally. */
  readChatName: (chatId: number) => Promise<string | null>;
  /** Enqueues the `joined` event of the current user for a strict chat. */
  enqueueJoined: (chatId: number) => Promise<void>;
  /** True when the stored chat is strict (`strictInfoOf`, ADR-007 section 3). */
  isStrict: (chatId: number) => Promise<boolean>;
  /** True when the outbox still holds rows for the chat. */
  hasOutboxRows: (chatId: number) => Promise<boolean>;
  /** The stored chat, or null when it is unknown locally. */
  readChat: (chatId: number) => Promise<ChatRow | null>;
  /** Generates the envelope event id of the `left` event. */
  newId: () => string;
};

export class ChatActions {
  /**
   * Chats whose upgrade is in flight. In memory on purpose: the flag only has to cover the
   * window between posting the event and the poll that stores it, and a restart re-reads the
   * log anyway.
   */
  private readonly upgrading = new Set<number>();

  constructor(private readonly deps: ChatActionsDeps) {}

  /** True while an upgrade of this chat is in flight. */
  isUpgrading(chatId: number): boolean {
    return this.upgrading.has(chatId);
  }

  async createGroup(input: {
    name: string;
    isPublic: boolean;
    moderation?: boolean;
  }): Promise<ChatActionResult> {
    const display = input.name.trim();
    if (display.length < 2)
      throw new Error("Der Name ist zu kurz (mindestens 2 Zeichen).");
    const strict = this.deps.strictCreation();
    const name = strict
      ? strictChatName(display, {
          kind: "group",
          moderation: input.moderation === true,
        })
      : display;
    try {
      const chatId = await this.deps.api.createChat(name, input.isPublic, false);
      const refreshed = await this.refreshAfterCreate();
      if (strict) {
        await this.verifyHeader(chatId, name, refreshed);
        await this.enqueueJoined(chatId);
      }
      return { chatId, refreshed };
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }
  }

  async createDirectChat(input: {
    name: string;
    inviteeHash: string;
  }): Promise<ChatActionResult> {
    const display = input.name.trim();
    if (display.length < 2)
      throw new Error("Der Name ist zu kurz (mindestens 2 Zeichen).");
    const inviteeHash = input.inviteeHash.trim();
    if (inviteeHash.length === 0)
      throw new Error("Einladungshash darf nicht leer sein.");
    const strict = this.deps.strictCreation();
    const name = strict
      ? strictChatName(display, { kind: "direct", moderation: false })
      : display;
    let chatId: number;
    try {
      chatId = await this.deps.api.createChat(name, false, true);
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }

    let refreshed = await this.refreshAfterCreate();
    if (strict) {
      await this.verifyHeader(chatId, name, refreshed);
      await this.enqueueJoined(chatId);
    }
    try {
      await this.deps.api.invite(chatId, inviteeHash);
      refreshed = await this.refreshAfterCreate();
      return { chatId, refreshed };
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        this.deps.onInvalidToken?.();
      }
      throw new InviteAfterCreateError(chatId, error);
    }
  }

  async invite(chatId: number, hash: string): Promise<boolean> {
    const inviteHash = hash.trim();
    if (inviteHash.length === 0)
      throw new Error("Einladungshash darf nicht leer sein.");
    try {
      await this.deps.api.invite(chatId, inviteHash);
      return this.refreshAfterCreate();
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }
  }

  async joinChat(chatId: number): Promise<{ refreshed: boolean }> {
    this.validateChatId(chatId);
    try {
      await this.deps.api.joinChat(chatId);
      const refreshed = await this.refreshAfterCreate();
      if (refreshed) await this.enqueueJoinedIfStrict(chatId);
      return { refreshed };
    } catch (error) {
      if (error instanceof ChatActionRejectedError) {
        await this.refreshAfterCreate();
      }
      return this.rethrowAfterInvalidToken(error);
    }
  }

  async rejectInvite(chatId: number): Promise<{ refreshed: boolean }> {
    this.validateChatId(chatId);
    try {
      await this.deps.api.rejectInvite(chatId);
      return { refreshed: await this.refreshAfterCreate() };
    } catch (error) {
      if (error instanceof ChatActionRejectedError) {
        await this.refreshAfterCreate();
      }
      return this.rethrowAfterInvalidToken(error);
    }
  }

  /**
   * Leaves a chat. In a strict chat the `left` event is posted first, so the membership interval
   * closes in the log before the server drops the membership (ADR-007 section 5). A queued
   * outbox row would be sent after `left` and would then belong to a closed interval, so leaving
   * is refused while rows are pending. A failing `left` post aborts everything: the user stays a
   * member and can retry. A failing `leavechat` after a posted `left` is rethrown; the log then
   * already says `left`, and the self-heal of the next sync re-enqueues `joined` if the user
   * comes back.
   */
  async leaveChat(chatId: number): Promise<{ refreshed: boolean }> {
    this.validateChatId(chatId);
    try {
      if (await this.deps.isStrict(chatId)) {
        if (await this.deps.hasOutboxRows(chatId)) throw new PendingOutboxError();
        const text = buildEventText(this.deps.newId(), {
          type: "left",
          payload: {},
        });
        await this.deps.api.postText(chatId, text);
      }
      await this.deps.api.leaveChat(chatId);
      return { refreshed: await this.refreshAfterCreate() };
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }
  }

  private validateChatId(chatId: number): void {
    if (!Number.isSafeInteger(chatId) || chatId < 0)
      throw new Error("Ungültige Chat-ID.");
  }

  /**
   * Turns an existing chat into a strict chat (ADR-007 section 3). The `chat.upgrade` event is
   * posted directly, not through the outbox: it must reach the server before the next poll, and
   * a queued row would be sent after any pending message and would then start the strict region
   * too late. A queued row is therefore refused with `PendingOutboxError`, like leaving.
   *
   * The event is posted once and never retried here; a failure leaves the chat unchanged and the
   * caller may try again. `isUpgrading` is true for the whole call, so the writer refuses writes
   * that would otherwise land in the wrong mode.
   */
  async upgradeChat(
    chatId: number,
    input: { moderation: boolean },
  ): Promise<void> {
    this.validateChatId(chatId);
    const chat = await this.deps.readChat(chatId);
    if (chat === null) throw new UpgradeNotAllowedError("not_active");
    const blocker = upgradeBlocker(chat);
    if (blocker !== null) throw new UpgradeNotAllowedError(blocker);
    if (await this.deps.hasOutboxRows(chatId)) throw new PendingOutboxError();

    const text = buildEventText(this.deps.newId(), {
      type: "chat.upgrade",
      payload: {
        kind: chat.directchat ? "direct" : "group",
        moderation: chat.directchat ? false : input.moderation,
      },
    });

    this.upgrading.add(chatId);
    try {
      await this.deps.api.postText(chatId, text);
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    } finally {
      this.upgrading.delete(chatId);
    }
  }

  private async refreshAfterCreate(): Promise<boolean> {
    try {
      const result = await this.deps.refreshChats();
      return result === "updated" || result === "unchanged";
    } catch {
      return false;
    }
  }

  /**
   * Proves that the server kept the strict name header (ADR-007 section 3). Only a successful
   * refresh can prove it; an offline refresh skips the check, because the local name is then
   * unknown and the next sync repairs the state. A mismatch deletes the chat again and reports
   * `StrictHeaderLostError`; a failing delete is ignored, the creation already failed.
   */
  private async verifyHeader(
    chatId: number,
    sentName: string,
    refreshed: boolean,
  ): Promise<void> {
    if (!refreshed) return;
    const stored = await this.deps.readChatName(chatId);
    if (stored === sentName) return;
    try {
      await this.deps.api.deleteChat(chatId);
    } catch {
      // Best effort: the chat is unusable either way, and the caller reports the header loss.
    }
    throw new StrictHeaderLostError();
  }

  /**
   * Enqueues the `joined` event of the current user. A failure is swallowed on purpose: the
   * event is a convention, the chat exists, and the self-heal of the next sync enqueues a
   * missing `joined` again (ADR-007 section 5).
   */
  private async enqueueJoined(chatId: number): Promise<void> {
    try {
      await this.deps.enqueueJoined(chatId);
    } catch {
      // Self-heal repairs a missing `joined`; a failed enqueue must not fail the creation.
    }
  }

  /**
   * Enqueues `joined` after a join, but only when the stored chat is strict. The decision comes
   * from `isStrict`, the same rule the sending code uses, so a header whose kind mismatches the
   * `directchat` flag no longer counts as strict here (ADR-007 section 3). A failing read is
   * swallowed like a failing enqueue: the join itself already succeeded.
   */
  private async enqueueJoinedIfStrict(chatId: number): Promise<void> {
    let strict: boolean;
    try {
      strict = await this.deps.isStrict(chatId);
    } catch {
      // The join succeeded; a missing `joined` is repaired by the self-heal of the next sync.
      return;
    }
    if (!strict) return;
    await this.enqueueJoined(chatId);
  }

  private rethrowAfterInvalidToken(error: unknown): never {
    if (error instanceof InvalidTokenError)
      this.deps.onInvalidToken?.();
    throw error;
  }
}
