import { buildEventText } from "../envelope";
import {
  ChatActionRejectedError,
  InvalidTokenError,
  PendingOutboxError,
  StrictHeaderLostError,
} from "./errors";
import type { ChatActionsApi, ChatRefreshResult } from "./ports";
import { strictChatName } from "./strictChat";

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
  /** The stored server name of a chat, or null when the chat is not stored locally. */
  readChatName: (chatId: number) => Promise<string | null>;
  /** Enqueues the `joined` event of the current user. */
  enqueueJoined: (chatId: number) => Promise<void>;
  /** True when the outbox still holds rows for the chat. */
  hasOutboxRows: (chatId: number) => Promise<boolean>;
  /** Generates the envelope event id of the `left` event. */
  newId: () => string;
};

/**
 * Every chat of this app is created with a header (ADR-011), and every chat in the local
 * storage has one, so joining and leaving always speak the envelope.
 */
export class ChatActions {
  constructor(private readonly deps: ChatActionsDeps) { }

  async createGroup(input: {
    name: string;
    isPublic: boolean;
    moderation?: boolean;
    kind?: "group" | "study-room" | "forum";
  }): Promise<ChatActionResult> {
    const display = input.name.trim();
    if (display.length < 2)
      throw new Error("Der Name ist zu kurz (mindestens 2 Zeichen).");
    const name = strictChatName(display, {
      kind: input.kind ?? "group",
      moderation: input.moderation === true,
    });
    try {
      const chatId = await this.deps.api.createChat(name, input.isPublic, false);
      const refreshed = await this.refreshAfterCreate();
      await this.verifyHeader(chatId, name, refreshed);
      await this.enqueueJoined(chatId);
      return { chatId, refreshed };
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }
  }

  async createForum(name: string, moderation: boolean): Promise<ChatActionResult> {
    return this.createGroup({ name, moderation, isPublic: true, kind: "forum" });
  }

  async createForumPost(
    forumId: number,
    title: string,
    body: string,
    actions: {
      requireForum: (id: number) => Promise<void>;
      sendBody: (id: number, text: string) => Promise<void>;
      publish: (forumId: number, chatId: number, title: string, preview: string) => Promise<void>;
    },
  ): Promise<ChatActionResult> {
    const display = title.trim();
    const text = body.trim();
    if (display.length > 100) throw new Error("Der Titel darf höchstens 100 Zeichen lang sein.");
    const name = strictChatName(display, { kind: "forum-post", moderation: false });
    buildEventText("forum-post-validation", { type: "message", payload: { text } });
    let end = Math.min(text.length, 300);
    if (end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end -= 1;
    await actions.requireForum(forumId);
    try {
      const chatId = await this.deps.api.createChat(name, true, false);
      const refreshed = await this.refreshAfterCreate();
      if (!refreshed) throw new Error("Der Server ist nicht erreichbar. Bitte prüfe deine Verbindung.");
      await this.verifyHeader(chatId, name, true);
      await this.deps.enqueueJoined(chatId);
      await actions.sendBody(chatId, text);
      await actions.requireForum(forumId);
      await actions.publish(forumId, chatId, display, text.slice(0, end));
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
    const name = strictChatName(display, { kind: "direct", moderation: false });
    let chatId: number;
    try {
      chatId = await this.deps.api.createChat(name, false, true);
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }

    let refreshed = await this.refreshAfterCreate();
    await this.verifyHeader(chatId, name, refreshed);
    await this.enqueueJoined(chatId);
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
      if (refreshed) await this.enqueueJoined(chatId);
      return { refreshed };
    } catch (error) {
      if (error instanceof ChatActionRejectedError) {
        await this.refreshAfterCreate();
      }
      return this.rethrowAfterInvalidToken(error);
    }
  }

  async joinForumPost(chatId: number, alreadyJoined = false): Promise<void> {
    this.validateChatId(chatId);
    try {
      if (!alreadyJoined) await this.deps.api.joinChat(chatId);
      if (!await this.refreshAfterCreate())
        throw new Error("Der Server ist nicht erreichbar. Bitte prüfe deine Verbindung.");
      await this.deps.enqueueJoined(chatId);
    } catch (error) {
      if (error instanceof ChatActionRejectedError) await this.refreshAfterCreate();
      this.rethrowAfterInvalidToken(error);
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

  async deleteChat(chatId: number): Promise<{ refreshed: boolean }> {
    this.validateChatId(chatId);
    try {
      if (await this.deps.hasOutboxRows(chatId)) throw new PendingOutboxError();
      await this.deps.api.deleteChat(chatId);
      return { refreshed: await this.refreshAfterCreate() };
    } catch (error) {
      return this.rethrowAfterInvalidToken(error);
    }
  }

  /**
   * Leaves a chat. The `left` event is posted first, so the membership interval closes in the
   * log before the server drops the membership (envelope spec section 5). A queued outbox row
   * would be sent after `left` and would then belong to a closed interval, so leaving is refused
   * while rows are pending. A failing `left` post aborts everything: the user stays a member and
   * can retry. A failing `leavechat` after a posted `left` is rethrown; the self-heal of the next
   * sync re-enqueues `joined` if the user comes back.
   */
  async leaveChat(chatId: number): Promise<{ refreshed: boolean }> {
    this.validateChatId(chatId);
    try {
      if (await this.deps.hasOutboxRows(chatId)) throw new PendingOutboxError();
      const text = buildEventText(this.deps.newId(), { type: "left", payload: {} });
      await this.deps.api.postText(chatId, text);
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

  private async refreshAfterCreate(): Promise<boolean> {
    try {
      const result = await this.deps.refreshChats();
      return result === "updated" || result === "unchanged";
    } catch {
      return false;
    }
  }

  /**
   * Proves that the server kept the header (envelope spec section 3). Only a successful refresh
   * can prove it; an offline refresh skips the check, because the local name is then unknown. A
   * chat whose header was altered is not stored at all (the sync drops it), so a missing stored
   * name counts as a mismatch. A mismatch deletes the chat again and reports
   * `StrictHeaderLostError`; a failing delete is ignored.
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
   * missing `joined` again.
   */
  private async enqueueJoined(chatId: number): Promise<void> {
    try {
      await this.deps.enqueueJoined(chatId);
    } catch {
      // Self-heal repairs a missing `joined`; a failed enqueue must not fail the action.
    }
  }

  private rethrowAfterInvalidToken(error: unknown): never {
    if (error instanceof InvalidTokenError) this.deps.onInvalidToken?.();
    throw error;
  }
}
