import { NetworkError, isAccessDeniedError } from '@/api/apiClient';
import { NoServerSelectedError, StaleAccountError } from '@/session/ports';

/** Shared by the auth screens, the chat actions and the sync banner. */
export const ACCESS_DENIED_MESSAGE =
    'Zugriff verweigert: Zugangstoken fehlt oder ist ungültig, oder das Anfragelimit wurde überschritten.';

export function describeAuthError(error: unknown, fallback: string): string {
    if (error instanceof StaleAccountError) {
        return 'Das lokale Konto gehört zu einem gelöschten Serverkonto. Die lokalen Daten müssen zuerst gelöscht werden.';
    }
    if (error instanceof NoServerSelectedError) return 'Es ist kein Server ausgewählt.';
    if (error instanceof NetworkError) return 'Der Server ist nicht erreichbar. Bitte prüfe deine Verbindung.';
    if (isAccessDeniedError(error)) return ACCESS_DENIED_MESSAGE;
    return error instanceof Error ? error.message : fallback;
}
