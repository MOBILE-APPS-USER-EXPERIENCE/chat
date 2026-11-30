import type { ChatRepository, MessageRepository } from '../storage/ports';
import type { ChatRow, RawMessage, RawMessageInput } from '../storage/types';
import { findUpgrade, strictInfoOf } from '../envelope';
import type { ProjectionRow, StrictUpgrade } from '../envelope';
import { ChatNotFoundError } from './errors';
import type { PollResult, SyncApi } from './ports';

export type PollDeps = {
    api: Pick<SyncApi, 'getMessages'>;
    chats: ChatRepository;
    messages: MessageRepository;
    now: () => number;
    /** Checked after every await that precedes a write; false means "discard and abort". */
    isCurrent: () => boolean;
};

const SKIPPED: PollResult = { status: 'skipped' };
const ABORTED: PollResult = { status: 'aborted' };
const NOT_FOUND: PollResult = { status: 'chat_not_found' };

/**
 * Stable fields only. usernick, userfullname and userhash are resolved by the server at read
 * time and may change legitimately, so they must never trigger a (destructive) reset.
 */
function sameMessage(a: RawMessage, b: RawMessageInput): boolean {
    return a.userid === b.userid && a.text === b.text && a.serverTime === b.serverTime
        && a.photoId === b.photoId && a.fileId === b.fileId;
}

/** Returns null when the server answers "chat does not exist". */
async function fetchMessages(deps: PollDeps, chatId: number, fromId: number): Promise<RawMessageInput[] | null> {
    try {
        return await deps.api.getMessages(chatId, fromId);
    } catch (error) {
        if (error instanceof ChatNotFoundError) return null;
        throw error;
    }
}

function toProjectionRows(messages: readonly RawMessageInput[]): ProjectionRow[] {
    return messages.map(message => ({ serverId: message.id, author: message.userid, text: message.text }));
}

/**
 * The upgrade to store with this batch, or undefined. Only a chat that is not strict yet is
 * scanned: a chat with a name header ignores upgrades, and a chat that already has a stored
 * upgrade keeps it (first wins, enforced by the repository as well).
 */
function upgradeFor(chat: ChatRow, messages: readonly RawMessageInput[]): StrictUpgrade | undefined {
    if (strictInfoOf(chat) !== null) return undefined;
    const found = findUpgrade(toProjectionRows(messages), chat);
    return found === null ? undefined : { fromId: found.serverId, ...found.header };
}

/**
 * Polls one chat with `fromid = max(cursor - 1, 0)`. The message returned with `id == cursor`
 * is an overlap check: if its content differs from the stored one, the chat was recreated and
 * the local copy is rebuilt. An empty result, or a first message with `id > cursor` (the cursor
 * message was deleted on the server), keeps all local data and only appends. Never purges.
 */
export async function pollChat(chatId: number, deps: PollDeps): Promise<PollResult> {
    const chat = await deps.chats.get(chatId);
    if (chat === null || !chat.joined) return SKIPPED;
    if (!deps.isCurrent()) return ABORTED;

    const cursor = chat.polledUpTo;
    const incoming = await fetchMessages(deps, chatId, Math.max(cursor - 1, 0));
    if (!deps.isCurrent()) return ABORTED;
    if (incoming === null) return NOT_FOUND;

    const overlap = cursor > 0 ? incoming.find(message => message.id === cursor) : undefined;
    if (overlap !== undefined) {
        const stored = await deps.messages.get(chatId, cursor);
        if (!deps.isCurrent()) return ABORTED;
        if (stored !== null && !sameMessage(stored, overlap)) return rebuildChat(chatId, deps);
    }

    const appended = await deps.messages.appendBatch(
        chatId, incoming, deps.now(), { upgrade: upgradeFor(chat, incoming) },
    );
    return {
        status: 'ok',
        inserted: appended.inserted,
        ...(appended.upgraded ? { upgraded: true as const } : {}),
    };
}

/** Fetches everything first, so a failing request changes nothing. */
async function rebuildChat(chatId: number, deps: PollDeps): Promise<PollResult> {
    const all = await fetchMessages(deps, chatId, 0);
    if (!deps.isCurrent()) return ABORTED;
    if (all === null) return NOT_FOUND;

    await deps.messages.resetChat(chatId);
    if (!deps.isCurrent()) return ABORTED;
    // resetChat cleared the stored upgrade, so the rebuilt log is scanned again.
    const chat = await deps.chats.get(chatId);
    if (!deps.isCurrent()) return ABORTED;
    const appended = await deps.messages.appendBatch(
        chatId, all, deps.now(), { upgrade: chat === null ? undefined : upgradeFor(chat, all) },
    );
    return {
        status: 'reset',
        inserted: appended.inserted,
        ...(appended.upgraded ? { upgraded: true as const } : {}),
    };
}
