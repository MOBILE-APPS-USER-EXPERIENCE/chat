import { useEffect, useState } from 'react';

import { session } from '@/session';
import type { AccessTokenState } from '@/session/ports';

type Entry = { serverId: string; state: AccessTokenState };

/**
 * Reads the gate-token state of a server and refreshes it whenever a token is stored or removed.
 * The token value itself is never part of the state.
 */
export function useAccessTokenState(serverId: string | null): AccessTokenState | null {
    const [entry, setEntry] = useState<Entry | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => session.subscribeAccessTokens(() => setVersion((value) => value + 1)), []);

    useEffect(() => {
        if (serverId === null) return;
        let active = true;
        session.getAccessTokenState(serverId).then(
            (state) => { if (active) setEntry({ serverId, state }); },
            () => { if (active) setEntry(null); },
        );
        return () => { active = false; };
    }, [serverId, version]);

    // A result for a previously selected server is never shown.
    return entry !== null && entry.serverId === serverId ? entry.state : null;
}
