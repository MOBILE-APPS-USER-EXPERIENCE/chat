import { ApiContext, ApiError, NetworkError, isAccessDeniedError, request } from './apiClient';

/** True only for code 200 and message 'Pong'. Server and network failures give false. */
export async function ping(context: ApiContext, timeoutMs?: number): Promise<boolean> {
    try {
        const res = await request<{ status: 'ok'; code: number; message: string; }>(
            'ping', {}, { includeToken: false, context, timeoutMs },
        );
        return res.code === 200 && res.message === 'Pong';
    } catch (error) {
        if (error instanceof ApiError || error instanceof NetworkError) return false;
        throw error;
    }
}

export type AccessCheckResult = 'ok' | 'access_denied' | 'unreachable';

/**
 * Three-state reachability check. `access_denied` means the gate answered with its HTML 403,
 * which covers a missing/wrong token and a rate limit alike; everything that is not a Pong and
 * not that 403 counts as `unreachable`.
 */
export async function checkAccess(context: ApiContext, timeoutMs?: number): Promise<AccessCheckResult> {
    try {
        const res = await request<{ status: 'ok'; code: number; message: string; }>(
            'ping', {}, { includeToken: false, context, timeoutMs },
        );
        return res.code === 200 && res.message === 'Pong' ? 'ok' : 'unreachable';
    } catch (error) {
        if (isAccessDeniedError(error)) return 'access_denied';
        if (error instanceof ApiError || error instanceof NetworkError) return 'unreachable';
        throw error;
    }
}
