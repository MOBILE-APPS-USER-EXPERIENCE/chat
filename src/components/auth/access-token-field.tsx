import { FontSize, Spacing } from '@/config/layout';
import { useAccessTokenState } from '@/hooks/use-access-token-state';
import { session } from '@/session';
import type { AccessTokenState } from '@/session/ports';
import { testServer } from '@/session/serverSettings';
import { useState, type ReactNode } from 'react';
import { Button, Spinner, Text, XStack, YStack } from 'tamagui';

import ConfirmDialog from '../confirm-dialog';
import { AuthField } from './auth-field';

const STATUS_LABELS: Record<AccessTokenState, string> = {
    stored: 'Gespeichert',
    dev_default: 'Aus der Entwicklungsumgebung',
    missing: 'Fehlt',
    not_required: 'Nicht erforderlich',
};

const ACCESS_DENIED_HINT = 'Zugriff verweigert: Zugangstoken fehlt oder ist ungültig.';

/**
 * The validation errors of `session.setAccessToken` (see sessionService.ts). They are plain
 * `Error`s with English messages, so they are matched by prefix and never shown as they are.
 */
const INVALID_TOKEN_PREFIXES = [
    'Access token must not be empty',
    'Access token must not contain whitespace',
    'Access token must not be longer than',
];
const INVALID_TOKEN_HINT = 'Das Zugangstoken ist ungültig (leer, mit Leerzeichen oder zu lang).';

function isInvalidTokenError(error: unknown): boolean {
    return (
        error instanceof Error &&
        INVALID_TOKEN_PREFIXES.some((prefix) => error.message.startsWith(prefix))
    );
}

type Props = {
    serverId: string;
    serverUrl: string;
    disabled?: boolean;
    /** Destructive actions need a confirmation; the profile screen sets this. */
    confirmRemoval?: boolean;
};

/**
 * Entry for the gate token of one server. The token is written to the SecretStore and never
 * shown again: the field is cleared after saving and only the status line remains.
 */
export function AccessTokenField({ serverId, serverUrl, disabled, confirmRemoval }: Readonly<Props>) {
    const state = useAccessTokenState(serverId);
    const [token, setToken] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    const [confirmVisible, setConfirmVisible] = useState(false);

    const blocked = !!disabled || busy;
    let saveButtonContent: ReactNode;
    if (busy) saveButtonContent = <Spinner color="background" />;
    else if (state === 'stored') saveButtonContent = 'Ändern';
    else saveButtonContent = 'Speichern';

    async function handleSave() {
        if (blocked) return;
        const value = token.trim();
        setError(undefined);
        setNotice(undefined);
        setBusy(true);
        try {
            await session.setAccessToken(serverId, value);
            setToken('');
            const result = await testServer(serverUrl, value);
            if (result === 'access_denied') setError(ACCESS_DENIED_HINT);
            else if (result === 'ok') setNotice('Zugangstoken gespeichert, Server erreichbar.');
            else setNotice('Zugangstoken gespeichert. Der Server ist gerade nicht erreichbar.');
        } catch (caughtError) {
            setError(
                isInvalidTokenError(caughtError)
                    ? INVALID_TOKEN_HINT
                    : 'Zugangstoken konnte nicht gespeichert werden.',
            );
        } finally {
            setBusy(false);
        }
    }

    async function handleRemove() {
        setConfirmVisible(false);
        setError(undefined);
        setNotice(undefined);
        setBusy(true);
        try {
            await session.clearAccessToken(serverId);
            setToken('');
            setNotice('Zugangstoken entfernt.');
        } catch {
            setError('Zugangstoken konnte nicht entfernt werden.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <YStack gap={Spacing.two}>
            <AuthField
                id="access-token"
                label="Zugangstoken"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Token des Servers"
                disabled={blocked}
                value={token}
                onChangeText={setToken}
                onSubmitEditing={() => void handleSave()}
            />

            <Text fontSize={FontSize.small} color="textSecondary">
                Status: {state === null ? '…' : STATUS_LABELS[state]}
            </Text>

            <XStack gap={Spacing.two}>
                <Button
                    flex={1}
                    h={48}
                    backgroundColor="text"
                    color="background"
                    disabled={blocked || token.trim() === ''}
                    onPress={() => void handleSave()}
                >
                    {saveButtonContent}
                </Button>
                <Button
                    flex={1}
                    h={48}
                    backgroundColor="backgroundElement"
                    color="text"
                    disabled={blocked || state !== 'stored'}
                    onPress={() => (confirmRemoval ? setConfirmVisible(true) : void handleRemove())}
                >
                    Entfernen
                </Button>
            </XStack>

            {!!notice && <Text color="text">{notice}</Text>}
            {!!error && <Text color="error">{error}</Text>}

            {!!confirmRemoval && (
                <ConfirmDialog
                    visible={confirmVisible}
                    title="Zugangstoken entfernen"
                    message="Ohne Zugangstoken kann sich die App nicht mehr mit diesem Server verbinden."
                    confirmLabel="Entfernen"
                    onConfirm={() => void handleRemove()}
                    onCancel={() => setConfirmVisible(false)}
                />
            )}
        </YStack>
    );
}
