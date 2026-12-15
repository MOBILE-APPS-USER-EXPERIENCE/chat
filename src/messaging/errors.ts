
/** The server reported that the chat does not exist (ApiError 458 from getmessages). */
export class ChatNotFoundError extends Error {
    constructor(message = 'Chat not found') {
        super(message);
        this.name = 'ChatNotFoundError';
    }
}

/** A queued read was cancelled before it reached the shared request gate. */
export class PollCancelledError extends Error {
    constructor() {
        super('Poll cancelled');
        this.name = 'PollCancelledError';
    }
}

/** Server data is stale for a join or invite rejection (ApiError 458). */
export class ChatActionRejectedError extends Error {
    constructor(message = 'Chat action rejected') {
        super(message);
        this.name = 'ChatActionRejectedError';
    }
}

/** The token is invalid (ApiError 456): the user has to log in again. */
export class InvalidTokenError extends Error {
    constructor(message = 'Invalid token') {
        super(message);
        this.name = 'InvalidTokenError';
    }
}

/** Access was denied with an invalid/non-JSON 403 response or the shared gate is blocked. */
export class AccessDeniedError extends Error {
    constructor(message = 'Access denied') {
        super(message);
        this.name = 'AccessDeniedError';
    }
}

/**
 * The server did not keep the strict chat name header after `createchat` (ADR-007 section 3).
 * The chat was deleted again, so the caller must not treat the creation as successful.
 */
export class StrictHeaderLostError extends Error {
    constructor(message = 'Strict chat header lost') {
        super(message);
        this.name = 'StrictHeaderLostError';
    }
}

/**
 * Leaving a strict chat was refused because the outbox still holds rows for it (ADR-007
 * section 5). Sending `left` before those rows would close the membership interval too early,
 * so the user has to send or discard them first.
 */
export class PendingOutboxError extends Error {
    constructor(message = 'Outbox still has rows for this chat') {
        super(message);
        this.name = 'PendingOutboxError';
    }
}

/** The server action succeeded, but removing the local data failed. */
export class ChatDeletionIncompleteError extends Error {
    constructor() {
        super('Der Chat wurde auf dem Server geändert, aber die lokalen Daten konnten nicht gelöscht werden.');
        this.name = 'ChatDeletionIncompleteError';
    }
}

/** Server data failed validation. The message names the field only, never the data. */
export class InvalidServerDataError extends Error {
    constructor(message = 'Invalid server data') {
        super(message);
        this.name = 'InvalidServerDataError';
    }
}
