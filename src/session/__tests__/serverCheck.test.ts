/** @jest-environment node */
import type { AccessCheckResult } from '../../api/connectivityService';
import { addAndSelectServer, checkServerUrl } from '../serverCheck';

function fakeCheck(result: AccessCheckResult | Error) {
    const calls: string[] = [];
    const check = async (url: string): Promise<AccessCheckResult> => {
        calls.push(url);
        if (result instanceof Error) throw result;
        return result;
    };
    return { check, calls };
}

function fakeAdd(existingUrls: string[], failure?: Error) {
    const changed: string[] = [];
    return {
        changed,
        deps: {
            listServerUrls: async () => existingUrls,
            changeServer: async (url: string) => {
                if (failure) throw failure;
                changed.push(url);
            },
        },
    };
}

describe('checkServerUrl', () => {
    it('does not check an invalid URL', async () => {
        const { check, calls } = fakeCheck('ok');
        expect(await checkServerUrl('ftp://x', check)).toEqual({ status: 'invalid', reason: 'unsupported_scheme' });
        expect(calls).toEqual([]);
    });

    it('checks the normalized URL and reports ok', async () => {
        const { check, calls } = fakeCheck('ok');
        expect(await checkServerUrl(' Example.com/chat/ ', check)).toEqual({
            status: 'ok',
            url: 'https://example.com/chat',
        });
        expect(calls).toEqual(['https://example.com/chat']);
    });

    it('reports unreachable when the check returns unreachable', async () => {
        const { check } = fakeCheck('unreachable');
        expect(await checkServerUrl('example.com', check)).toEqual({
            status: 'unreachable',
            url: 'https://example.com',
        });
    });

    it('reports access_denied when the gate answers with its HTML 403', async () => {
        const { check } = fakeCheck('access_denied');
        expect(await checkServerUrl('example.com', check)).toEqual({
            status: 'access_denied',
            url: 'https://example.com',
        });
    });

    it('propagates unexpected check errors', async () => {
        const { check } = fakeCheck(new Error('boom'));
        await expect(checkServerUrl('example.com', check)).rejects.toThrow('boom');
    });
});

describe('addAndSelectServer', () => {
    it('does not call changeServer for an invalid URL', async () => {
        const { deps, changed } = fakeAdd([]);
        expect(await addAndSelectServer('https://u:p@example.com', deps)).toEqual({
            status: 'invalid',
            reason: 'has_credentials',
        });
        expect(changed).toEqual([]);
    });

    it('adds and selects a new server', async () => {
        const { deps, changed } = fakeAdd(['https://api.chat.throin.de']);
        expect(await addAndSelectServer('example.com/', deps)).toEqual({
            status: 'added',
            url: 'https://example.com',
        });
        expect(changed).toEqual(['https://example.com']);
    });

    it('reports an existing server (matched after normalization) and still selects it', async () => {
        const { deps, changed } = fakeAdd(['https://api.chat.throin.de']);
        expect(await addAndSelectServer('https://api.chat.throin.de/', deps)).toEqual({
            status: 'existing',
            url: 'https://api.chat.throin.de',
        });
        expect(changed).toEqual(['https://api.chat.throin.de']);
    });

    it('propagates changeServer errors', async () => {
        const { deps } = fakeAdd([], new Error('storage failed'));
        await expect(addAndSelectServer('example.com', deps)).rejects.toThrow('storage failed');
    });
});
