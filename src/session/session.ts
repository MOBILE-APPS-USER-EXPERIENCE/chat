import { setActiveContext } from '../api/apiClient';
import * as authService from '../api/authService';
import { keyValueStore, registry, removeLegacyStorage, secretStore } from '../storage';
import { accountStorage } from '../storage/accountStorage';
import type { AuthApi } from './ports';
import { buildAccessHeaders, devAccessToken } from './serverHeaders';
import { SessionService } from './sessionService';

const authApi: AuthApi = {
    login: async (ctx, userid, password) => {
        const { token, hash } = await authService.login(ctx, userid, password);
        return { token, hash };
    },
    register: async (ctx, userid, password, nickname, fullname) => {
        const { token, hash } = await authService.register(ctx, userid, password, nickname, fullname);
        return { token, hash };
    },
    logout: (ctx, options) => authService.logout(ctx, options),
    deregister: (ctx) => authService.deregister(ctx),
};

// Constructing the service touches no storage; init() is started from an effect.
export const session = new SessionService({
    registry,
    secrets: secretStore,
    kv: keyValueStore,
    authApi,
    setActiveContext,
    buildAccessHeaders,
    // Development prefill only; a production export drops it (see serverHeaders.ts).
    defaultAccessToken: () => devAccessToken(),
    now: Date.now,
    // Users have to log in again after the update; the old plain-text values and the old
    // key-value blobs are removed (their data is dropped, see ADR-006).
    legacyCleanup: removeLegacyStorage,
    // Removing an account also deletes its local database (best effort, see ADR-005).
    onAccountRemoved: async (accountId) => {
        await accountStorage.destroy(accountId);
    },
});
