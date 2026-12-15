import { buildChatName, chatHeaderOf, type SystemPurpose } from '@/envelope';
import type { ChatRow } from '../storage/types';
import { AccessDeniedError, InvalidTokenError } from './errors';
import { pollChat } from './pollChat';
import type {
    ChatRefreshResult, CycleDetails, CycleOptions, CycleResult, PollResult, SyncConfig, SyncDeps, SyncErrorInfo,
} from './ports';
import { DEFAULT_SYNC_CONFIG } from './ports';
import { resolveSystemChats } from '../utils/system-chats';

type StopReason = 'offline' | 'access_denied' | 'invalid_token' | 'aborted';
type Attempt<T> = { ok: true; value: T } | { ok: false };

/** Internal signal that ends the running cycle. */
class CycleStop extends Error {
    constructor(readonly reason: StopReason) {
        super(`Cycle stopped: ${reason}`);
        this.name = 'CycleStop';
    }
}

function describeError(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown error';
}

/** The repositories throw a plain Error whose message starts with "hash collision". */
function isHashCollision(error: unknown): boolean {
    return error instanceof Error && error.message.startsWith('hash collision');
}

/**
 * Orchestrates one sync cycle: chats, profiles, polling, and existence probes for chats that
 * `getchats` stopped listing. No timers: the caller decides when to run a cycle. All throttle
 * state is in memory and per instance.
 */
export class SyncService {
    private readonly config: SyncConfig;
    private disposed = false;
    private running: Promise<CycleResult> | null = null;
    private lastAppliedChatsSnapshot: string | undefined;
    private lastProfilesAt: number | undefined;
    private readonly lastOtherPollAt = new Map<number, number>();
    private readonly lastMissingCheckAt = new Map<number, number>();
    private fullSystemSnapshotSeen = false;
    private readonly systemReconcileInFlight = new Set<SystemPurpose>();
    /** Per-chat promise chain; entries never reject. */
    private readonly pollTails = new Map<number, Promise<void>>();

    constructor(private readonly deps: SyncDeps) {
        this.config = { ...DEFAULT_SYNC_CONFIG, ...deps.config };
    }

    /** A second call while a cycle runs returns the running promise (its options win). */
    runCycle(opts: CycleOptions = {}): Promise<CycleResult> {
        if (this.running !== null) return this.running;
        if (!this.alive()) return Promise.resolve({ status: 'aborted' });
        const run = this.executeCycle(opts).finally(() => {
            if (this.running === run) this.running = null;
        });
        this.running = run;
        return run;
    }

    /**
     * On-demand poll of one chat, serialized with cycle polls of the same chat. Errors propagate;
     * an invalid token additionally calls `onInvalidToken` (only if the account is still current).
     */
    async pollNow(chatId: number): Promise<PollResult> {
        if (!this.alive()) return { status: 'aborted' };
        try {
            return await this.pollSerialized(chatId);
        } catch (error) {
            if (error instanceof InvalidTokenError && this.alive()) this.deps.onInvalidToken?.();
            throw error;
        }
    }

    /** Score reads are the only unjoined reads, and are limited to public forum-post chats. */
    async pollForumScore(
        chatId: number, isStillOpen: () => boolean, beforeRequest?: () => Promise<void>,
    ): Promise<PollResult> {
        if (!this.alive() || !isStillOpen()) return { status: 'aborted' };
        try {
            return await this.pollSerialized(chatId, true, isStillOpen, beforeRequest);
        } catch (error) {
            if (error instanceof InvalidTokenError && this.alive()) this.deps.onInvalidToken?.();
            throw error;
        }
    }

    /**
     * Refreshes only the chat list. If a cycle is already running, wait for it to finish first
     * and then fetch once more, so a stale snapshot cannot overwrite a newer server snapshot.
     */
    async refreshChats(): Promise<ChatRefreshResult> {
        if (!this.alive()) return 'aborted';
        if (this.running !== null) {
            await this.running.catch(() => undefined);
            if (!this.alive()) return 'aborted';
        }
        const report: CycleDetails = {
            chats: 'failed',
            profiles: 'skipped',
            polled: [],
            gone: [],
            errors: [],
        };
        try {
            await this.syncChats(report);
            if (!this.alive()) return 'aborted';
            if (report.chats === 'updated') return 'updated';
            if (report.chats === 'unchanged') return 'unchanged';
            return 'failed';
        } catch (error) {
            if (!(error instanceof CycleStop)) return 'failed';
            if (!this.alive()) return 'aborted';
            if (error.reason === 'invalid_token') {
                this.deps.onInvalidToken?.();
                return 'invalid_token';
            }
            if (error.reason === 'access_denied') return 'access_denied';
            if (error.reason === 'offline') return 'offline';
            return 'aborted';
        }
    }

    /** A local purge changes the stored snapshot even when the server list is unchanged. */
    invalidateChatSnapshot(): void {
        this.lastAppliedChatsSnapshot = undefined;
    }

    /** After this, no storage writes and no new requests. An in-flight cycle finishes without writing. */
    dispose(): void {
        this.disposed = true;
        this.lastOtherPollAt.clear();
        this.lastMissingCheckAt.clear();
    }

    // ---- cycle -----------------------------------------------------------------------------

    private async executeCycle(opts: CycleOptions): Promise<CycleResult> {
        const report: CycleDetails = { chats: 'failed', profiles: 'skipped', polled: [], gone: [], errors: [] };
        try {
            this.assertAlive();
            await this.syncChats(report);
            await this.syncProfiles(report);
            await this.pollChats(opts, report);
            return { status: 'ok', ...report };
        } catch (error) {
            if (!(error instanceof CycleStop)) throw error;
            // A stale account must neither report its token nor its network state.
            if (!this.alive()) return { status: 'aborted' };
            if (error.reason === 'invalid_token') {
                this.deps.onInvalidToken?.();
                return { status: 'invalid_token' };
            }
            if (error.reason === 'access_denied') return { status: 'access_denied' };
            if (error.reason === 'offline') return { status: 'offline' };
            return { status: 'aborted' };
        }
    }

    private async syncChats(report: CycleDetails): Promise<void> {
        this.assertAlive();
        const fetched = await this.attempt(null, report.errors, () => this.deps.api.getChats());
        this.assertAlive();
        if (!fetched.ok) return;   // report.chats stays 'failed'; nothing is applied
        this.fullSystemSnapshotSeen = true;
        // ADR-011: only chats with a valid header exist for this app. Chat 0 and foreign chats are
        // dropped here, so they are never stored, polled, listed or searched.
        const ours = fetched.value.filter(chat => chatHeaderOf(chat) !== null);
        const snapshotJson = JSON.stringify(ours);
        if (this.lastAppliedChatsSnapshot !== undefined &&
            snapshotJson === this.lastAppliedChatsSnapshot) {
            report.chats = 'unchanged';
            return;
        }
        const applied = await this.attempt(null, report.errors, () =>
            this.deps.storage.chats.applySnapshot(ours, this.deps.now()));
        if (applied.ok) {
            this.lastAppliedChatsSnapshot = snapshotJson;
            report.chats = 'updated';
        } else {
            report.chats = 'failed';
        }
        await this.reconcileSystemChats(ours, report);
    }

    private async syncProfiles(report: CycleDetails): Promise<void> {
        this.assertAlive();
        if (!this.isDue(this.lastProfilesAt, this.config.profilesIntervalMs)) return;
        const fetched = await this.attempt(null, report.errors, () => this.deps.api.getProfiles());
        this.assertAlive();
        if (!fetched.ok) {
            report.profiles = 'failed';
            return;
        }
        // Throttle on a successful fetch, also when applying conflicts: the same data would conflict again.
        this.lastProfilesAt = this.deps.now();
        try {
            await this.deps.storage.profiles.applyDirectory(fetched.value, this.deps.now());
            report.profiles = 'updated';
        } catch (error) {
            if (isHashCollision(error)) {
                report.profiles = 'conflict';
                return;
            }
            report.errors.push({ chatId: null, message: describeError(error) });
            report.profiles = 'failed';
        }
    }

    private async pollChats(opts: CycleOptions, report: CycleDetails): Promise<void> {
        this.assertAlive();
        const listed = await this.attempt(null, report.errors, () => this.deps.storage.chats.list());
        this.assertAlive();
        if (!listed.ok) return;
        const rows = listed.value;
        const lowestSystem = new Map<SystemPurpose, number>();
        for (const row of rows) {
            const header = chatHeaderOf(row);
            if (header?.kind !== 'system' || header.purpose === undefined) continue;
            const current = lowestSystem.get(header.purpose);
            if (current === undefined || row.id < current) {
                lowestSystem.set(header.purpose, row.id);
            }
        }
        const handled = new Set<number>();

        // The open chat is polled every cycle, if joined.
        const open = opts.openChatId === undefined
            ? undefined
            : rows.find(row => row.id === opts.openChatId && row.joined &&
                row.missingSince === null && row.goneAt === null &&
                this.isResolvedSystemChat(row, lowestSystem));
        if (open !== undefined) {
            handled.add(open.id);
            await this.pollOne(open, report);
        }

        // Other chats: only when due, one request at a time (sequential, to spare the server).
        for (const row of rows) {
            if (!this.isResolvedSystemChat(row, lowestSystem)) continue;
            if (chatHeaderOf(row)?.kind === 'forum-post') continue;
            if (handled.has(row.id) || !row.joined || row.missingSince !== null || row.goneAt !== null) continue;
            if (!this.isDue(this.lastOtherPollAt.get(row.id), this.config.otherChatsIntervalMs)) continue;
            handled.add(row.id);
            await this.pollOne(row, report);
        }

        // Chats that getchats stopped listing: existence check, at most once per interval.
        for (const row of rows) {
            if (!this.isResolvedSystemChat(row, lowestSystem)) continue;
            const kind = chatHeaderOf(row)?.kind;
            if (kind === 'forum-post' || (kind === 'forum' && !row.joined)) continue;
            if (handled.has(row.id) || row.missingSince === null || row.goneAt !== null ||
                row.polledUpTo <= 0) continue;
            if (!this.isDue(this.lastMissingCheckAt.get(row.id), this.config.missingCheckIntervalMs)) continue;
            this.lastMissingCheckAt.set(row.id, this.deps.now());
            const checked = await this.attempt(row.id, report.errors, () => this.checkMissing(row.id));
            if (checked.ok && checked.value) report.gone.push(row.id);
        }
    }

    private async pollOne(row: ChatRow, report: CycleDetails): Promise<void> {
        this.lastOtherPollAt.set(row.id, this.deps.now());
        const outcome = await this.attempt(row.id, report.errors, () => this.pollSerialized(row.id));
        if (!outcome.ok) return;
        if (outcome.value.status === 'aborted') throw new CycleStop('aborted');
        report.polled.push({ chatId: row.id, result: outcome.value });

    }

    private async reconcileSystemChats(
        snapshot: readonly import('../storage/types').ChatSnapshot[],
        report: CycleDetails,
    ): Promise<void> {
        if (this.deps.chatActions === undefined) return;
        for (const purpose of ['admin', 'profiles'] as const) {
            if (!this.alive()) return;
            if (this.systemReconcileInFlight.has(purpose)) continue;
            this.systemReconcileInFlight.add(purpose);
            try {
                await this.reconcileSystemPurpose(purpose, snapshot, report);
            } finally {
                this.systemReconcileInFlight.delete(purpose);
            }
        }
    }

    private async reconcileSystemPurpose(
        purpose: SystemPurpose,
        snapshot: readonly import('../storage/types').ChatSnapshot[],
        report: CycleDetails,
    ): Promise<void> {
        let resolved = resolveSystemChats(snapshot)[purpose];

        if (resolved !== null && !resolved.joined) {
            const joined = await this.attempt(resolved.id, report.errors, () =>
                this.deps.chatActions!.joinChat(resolved!.id));
            if (!joined.ok) return;
            await this.enqueueSystemJoined(resolved.id);
            await this.refreshSystemSnapshot(report);
            return;
        }

        if (resolved !== null) {
            return;
        }

        if (!this.fullSystemSnapshotSeen) return;
        const sentName = buildChatName({
            kind: 'system',
            moderation: false,
            purpose,
            name: purpose,
        });
        const created = await this.attempt(null, report.errors, () =>
            this.deps.chatActions!.createChat(sentName, true, false));
        if (!created.ok) return;
        const createdId = created.value;
        const reread = await this.attempt(createdId, report.errors, () => this.deps.api.getChats());
        if (!reread.ok) return;
        await this.applySystemSnapshot(reread.value, report);

        const storedName = await this.deps.storage.chats.get(createdId);
        this.assertAlive();
        if (storedName === null || storedName.name !== sentName) {
            await this.attempt(createdId, report.errors, () =>
                this.deps.chatActions!.deleteChat(createdId));
            return;
        }

        const rereadResolved = resolveSystemChats(
            reread.value.filter(chat => chatHeaderOf(chat) !== null),
        )[purpose];
        if (rereadResolved !== null && rereadResolved.id < createdId) {
            await this.attempt(createdId, report.errors, () =>
                this.deps.chatActions!.deleteChat(createdId));
            resolved = rereadResolved;
        } else {
            resolved = rereadResolved ?? null;
        }

        if (resolved !== null && !resolved.joined) {
            const joined = await this.attempt(resolved.id, report.errors, () =>
                this.deps.chatActions!.joinChat(resolved.id));
            if (joined.ok) await this.enqueueSystemJoined(resolved.id);
        }
    }

    private async refreshSystemSnapshot(report: CycleDetails): Promise<void> {
        const reread = await this.attempt(null, report.errors, () => this.deps.api.getChats());
        if (reread.ok) await this.applySystemSnapshot(reread.value, report);
    }

    private async applySystemSnapshot(
        fetched: readonly import('../storage/types').ChatSnapshot[],
        report: CycleDetails,
    ): Promise<void> {
        const ours = fetched.filter(chat => chatHeaderOf(chat) !== null);
        const snapshotJson = JSON.stringify(ours);
        if (snapshotJson === this.lastAppliedChatsSnapshot) {
            report.chats = 'unchanged';
            return;
        }
        const applied = await this.attempt(null, report.errors, () =>
            this.deps.storage.chats.applySnapshot(ours, this.deps.now()));
        if (applied.ok) {
            this.lastAppliedChatsSnapshot = snapshotJson;
            report.chats = 'updated';
        }
    }

    private async enqueueSystemJoined(chatId: number): Promise<void> {
        if (this.deps.enqueueJoined === undefined) return;
        try {
            await this.deps.enqueueJoined(chatId);
        } catch {
            // The next sync repairs a missing joined event; this callback must not fail reconciliation.
        }
    }

    // ---- per-chat operations (serialized) --------------------------------------------------

    private pollSerialized(
        chatId: number, forumScore = false, isStillOpen: () => boolean = () => true,
        beforeRequest?: () => Promise<void>,
    ): Promise<PollResult> {
        return this.serialized(chatId, () => pollChat(chatId, {
            api: this.deps.api,
            chats: this.deps.storage.chats,
            messages: this.deps.storage.messages,
            now: () => this.deps.now(),
            isCurrent: () => this.alive() && isStillOpen(),
            beforeRequest,
        }, forumScore));
    }

    /** True only when an empty existence probe newly marks the chat gone. */
    private checkMissing(chatId: number): Promise<boolean> {
        return this.serialized(chatId, async () => {
            const row = await this.deps.storage.chats.get(chatId);
            this.assertAlive();
            if (row === null || row.missingSince === null || row.goneAt !== null ||
                row.polledUpTo <= 0) return false;
            const messages = await this.deps.api.getMessages(chatId, row.polledUpTo - 1);
            this.assertAlive();
            const currentRow = await this.deps.storage.chats.get(chatId);
            this.assertAlive();
            if (currentRow === null || currentRow.missingSince === null ||
                currentRow.goneAt !== null || currentRow.polledUpTo <= 0) return false;
            if (messages.length > 0) return false;
            // If an admin removed the cursor message and there is nothing newer, this can be a
            // false positive; the local history remains readable, so it is harmless.
            const marked = await this.deps.storage.chats.markGone(chatId, this.deps.now());
            this.assertAlive();
            return marked;
        });
    }

    private serialized<T>(chatId: number, task: () => Promise<T>): Promise<T> {
        const previous = this.pollTails.get(chatId) ?? Promise.resolve();
        const run = previous.then(task);
        // The tail never rejects, so one failed task cannot block the chain.
        const tail = run.then(() => undefined, () => undefined);
        this.pollTails.set(chatId, tail);
        void tail.then(() => {
            if (this.pollTails.get(chatId) === tail) this.pollTails.delete(chatId);
        });
        return run;
    }

    // ---- helpers ---------------------------------------------------------------------------

    /**
     * Runs one step. Fatal errors (invalid token, network) become a CycleStop; any other error is
     * collected in `errors` and the cycle goes on.
     */
    private async attempt<T>(
        chatId: number | null, errors: SyncErrorInfo[], operation: () => Promise<T>,
    ): Promise<Attempt<T>> {
        try {
            return { ok: true, value: await operation() };
        } catch (error) {
            if (error instanceof CycleStop) throw error;
            if (error instanceof InvalidTokenError) throw new CycleStop('invalid_token');
            if (error instanceof AccessDeniedError) throw new CycleStop('access_denied');
            if (this.deps.isNetworkError(error)) throw new CycleStop('offline');
            errors.push({ chatId, message: describeError(error) });
            return { ok: false };
        }
    }

    private alive(): boolean {
        return !this.disposed && this.deps.isCurrent();
    }

    private assertAlive(): void {
        if (!this.alive()) throw new CycleStop('aborted');
    }

    private isDue(last: number | undefined, intervalMs: number): boolean {
        return last === undefined || this.deps.now() - last >= intervalMs;
    }

    private isResolvedSystemChat(
        row: ChatRow,
        lowestSystem: ReadonlyMap<SystemPurpose, number>,
    ): boolean {
        const header = chatHeaderOf(row);
        if (header?.kind !== 'system' || header.purpose === undefined) return true;
        return lowestSystem.get(header.purpose) === row.id;
    }

}
