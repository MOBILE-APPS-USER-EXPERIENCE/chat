import { DEFAULT_SERVER_URL } from '../storage/registry/defaultServers';
import { normalizeServerUrl } from '../storage/registryRules';

export const ACCESS_TOKEN_HEADER = 'X-Access-Token';

/**
 * Headers for a server gate token. An absent or empty token yields no header at all, so the
 * request looks exactly like one from a client that never had a token.
 */
export function buildAccessHeaders(token: string | null): Record<string, string> {
    if (token === null || token === '') return {};
    return { [ACCESS_TOKEN_HEADER]: token };
}

/** Only the HS default server sits behind the Apache gate; the backup and custom servers do not. */
export function serverRequiresAccessToken(url: string): boolean {
    return normalizeServerUrl(url) === DEFAULT_SERVER_URL;
}

/**
 * Development prefill from `.env.development.local`. `__DEV__` is a compile-time constant, so a
 * production export drops this branch and the value never reaches the bundle. The env is read
 * lazily inside the function, never at import time.
 */
export function devAccessToken(): string | null {
    if (!__DEV__) return null;
    const value = process.env.EXPO_PUBLIC_X_ACCESS_TOKEN;
    return value === undefined || value === '' ? null : value;
}
