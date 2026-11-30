import { ApiError, INVALID_RESPONSE_MESSAGE, NetworkError } from '@/api/apiClient';
import { NoServerSelectedError, StaleAccountError } from '@/session/ports';
import { ACCESS_DENIED_MESSAGE, describeAuthError } from './auth-error';

const FALLBACK = 'Unbekannter Fehler';

describe('describeAuthError', () => {
    it('explains the HTML 403 of the gate', () => {
        const error = new ApiError(403, INVALID_RESPONSE_MESSAGE);
        expect(describeAuthError(error, FALLBACK)).toBe(ACCESS_DENIED_MESSAGE);
        expect(ACCESS_DENIED_MESSAGE).toBe(
            'Zugriff verweigert: Zugangstoken fehlt oder ist ungültig, oder das Anfragelimit wurde überschritten.',
        );
    });

    it('keeps a JSON 403 message as it is', () => {
        expect(describeAuthError(new ApiError(403, 'Rate limited'), FALLBACK)).toBe('Rate limited');
    });

    it('keeps the other known cases', () => {
        expect(describeAuthError(new StaleAccountError('a'), FALLBACK)).toContain('gelöschten Serverkonto');
        expect(describeAuthError(new NoServerSelectedError(), FALLBACK)).toBe('Es ist kein Server ausgewählt.');
        expect(describeAuthError(new NetworkError(), FALLBACK)).toContain('nicht erreichbar');
        expect(describeAuthError(new ApiError(455, 'Wrong password'), FALLBACK)).toBe('Wrong password');
        expect(describeAuthError('nope', FALLBACK)).toBe(FALLBACK);
    });
});
