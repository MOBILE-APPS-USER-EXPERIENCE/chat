import { ApiError, INVALID_RESPONSE_MESSAGE, NetworkError, isAccessDeniedError } from '../apiClient';
import { checkAccess, ping } from '../connectivityService';

jest.mock('expo-network', () => ({
    getNetworkStateAsync: jest.fn().mockResolvedValue({ isConnected: true }),
}));

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();
const realFetch = globalThis.fetch;

function fakeResponse(body: string | object, status = 200): Response {
    return {
        status,
        headers: { get: () => 'application/json' },
        text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    } as unknown as Response;
}

const pong = () => fakeResponse({ status: 'ok', code: 200, message: 'Pong' });
const htmlForbidden = () => fakeResponse('<html><body>403 Forbidden</body></html>', 403);

const CTX = { baseUrl: 'https://a.example/chat', headers: { 'X-Access-Token': 'gate-1' } };

beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe('isAccessDeniedError', () => {
    it('is true only for an ApiError 403 with the invalid-response message', () => {
        expect(isAccessDeniedError(new ApiError(403, INVALID_RESPONSE_MESSAGE))).toBe(true);
        expect(isAccessDeniedError(new ApiError(403, 'Rate limited'))).toBe(false);
        expect(isAccessDeniedError(new ApiError(456, INVALID_RESPONSE_MESSAGE))).toBe(false);
        expect(isAccessDeniedError(new NetworkError())).toBe(false);
        expect(isAccessDeniedError(new Error(INVALID_RESPONSE_MESSAGE))).toBe(false);
        expect(isAccessDeniedError(null)).toBe(false);
    });
});

describe('checkAccess', () => {
    it('returns ok for a Pong', async () => {
        fetchMock.mockResolvedValue(pong());
        await expect(checkAccess(CTX)).resolves.toBe('ok');
    });

    it('sends the context headers and no token', async () => {
        fetchMock.mockResolvedValue(pong());
        await checkAccess(CTX);
        const [url, init] = fetchMock.mock.calls[0];
        expect(new URLSearchParams(url.split('?')[1]).has('token')).toBe(false);
        expect(init?.headers).toEqual({ 'X-Access-Token': 'gate-1' });
    });

    it('returns access_denied for the HTML 403 of the gate', async () => {
        fetchMock.mockResolvedValue(htmlForbidden());
        await expect(checkAccess(CTX)).resolves.toBe('access_denied');
    });

    it('returns unreachable for a JSON error, a wrong answer and a network failure', async () => {
        fetchMock.mockResolvedValue(fakeResponse({ status: 'error', code: 455, message: 'Nope' }));
        await expect(checkAccess(CTX)).resolves.toBe('unreachable');
        fetchMock.mockResolvedValue(fakeResponse({ status: 'ok', code: 200, message: 'Something' }));
        await expect(checkAccess(CTX)).resolves.toBe('unreachable');
        fetchMock.mockRejectedValue(new TypeError('fetch failed'));
        await expect(checkAccess(CTX)).resolves.toBe('unreachable');
    });
});

describe('ping', () => {
    it('stays a boolean check', async () => {
        fetchMock.mockResolvedValue(pong());
        await expect(ping(CTX)).resolves.toBe(true);
        fetchMock.mockResolvedValue(htmlForbidden());
        await expect(ping(CTX)).resolves.toBe(false);
    });
});
