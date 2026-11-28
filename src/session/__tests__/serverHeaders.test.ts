import { DEFAULT_SERVER_URL } from '../../storage/registry/defaultServers';
import { buildAccessHeaders, devAccessToken, serverRequiresAccessToken } from '../serverHeaders';

const original = process.env.EXPO_PUBLIC_X_ACCESS_TOKEN;

afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_X_ACCESS_TOKEN;
    else process.env.EXPO_PUBLIC_X_ACCESS_TOKEN = original;
    jest.restoreAllMocks();
});

describe('buildAccessHeaders', () => {
    it('returns the header for a token', () => {
        expect(buildAccessHeaders('secret-token')).toEqual({ 'X-Access-Token': 'secret-token' });
    });

    it('returns no header for a missing or empty token', () => {
        expect(buildAccessHeaders(null)).toEqual({});
        expect(buildAccessHeaders('')).toEqual({});
    });
});

describe('serverRequiresAccessToken', () => {
    it('is true only for the default server, also with a trailing slash', () => {
        expect(serverRequiresAccessToken(DEFAULT_SERVER_URL)).toBe(true);
        expect(serverRequiresAccessToken(`${DEFAULT_SERVER_URL}/`)).toBe(true);
        expect(serverRequiresAccessToken(`  ${DEFAULT_SERVER_URL}//  `)).toBe(true);
    });

    it('is false for other servers', () => {
        expect(serverRequiresAccessToken('https://api.chat.throin.de')).toBe(false);
        expect(serverRequiresAccessToken('https://other.example')).toBe(false);
    });
});

describe('devAccessToken', () => {
    it('reads the env lazily on every call', () => {
        process.env.EXPO_PUBLIC_X_ACCESS_TOKEN = 'first-token';
        expect(devAccessToken()).toBe('first-token');
        process.env.EXPO_PUBLIC_X_ACCESS_TOKEN = 'second-token';
        expect(devAccessToken()).toBe('second-token');
    });

    it('returns null when the env is unset or empty', () => {
        delete process.env.EXPO_PUBLIC_X_ACCESS_TOKEN;
        expect(devAccessToken()).toBeNull();
        process.env.EXPO_PUBLIC_X_ACCESS_TOKEN = '';
        expect(devAccessToken()).toBeNull();
    });

    it('returns null outside development, so a production export never sees the value', () => {
        process.env.EXPO_PUBLIC_X_ACCESS_TOKEN = 'secret-token';
        const globals = globalThis as { __DEV__?: boolean };
        const previous = globals.__DEV__;
        globals.__DEV__ = false;
        try {
            expect(devAccessToken()).toBeNull();
        } finally {
            globals.__DEV__ = previous;
        }
    });
});
