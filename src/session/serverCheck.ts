import type { AccessCheckResult } from '../api/connectivityService';
import { parseServerUrl, type ServerUrlFailure } from './serverUrl';

export type CheckServerResult =
    | { status: 'invalid'; reason: ServerUrlFailure }
    | { status: 'ok'; url: string }
    | { status: 'access_denied'; url: string }
    | { status: 'unreachable'; url: string };

export type AddServerResult =
    | { status: 'invalid'; reason: ServerUrlFailure }
    | { status: 'added'; url: string }
    | { status: 'existing'; url: string };

export type AddServerDeps = {
    listServerUrls: () => Promise<readonly string[]>;
    changeServer: (url: string) => Promise<void>;
};

/** Parses the input; checks only a valid URL. Errors thrown by `check` propagate. */
export async function checkServerUrl(
    input: string,
    check: (url: string) => Promise<AccessCheckResult>,
): Promise<CheckServerResult> {
    const parsed = parseServerUrl(input);
    if (!parsed.ok) return { status: 'invalid', reason: parsed.reason };
    const result = await check(parsed.url);
    return { status: result, url: parsed.url };
}

/** Adds (if new) and selects the server. Reports whether the URL was already registered. */
export async function addAndSelectServer(
    input: string,
    deps: AddServerDeps,
): Promise<AddServerResult> {
    const parsed = parseServerUrl(input);
    if (!parsed.ok) return { status: 'invalid', reason: parsed.reason };
    const existing = (await deps.listServerUrls()).includes(parsed.url);
    await deps.changeServer(parsed.url);
    return { status: existing ? 'existing' : 'added', url: parsed.url };
}
