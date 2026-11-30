# ADR-006: Client data policy

- Status: Accepted
- Related: ADR-005, ADR-007, `docs/db-model.dbml`

## Context

The server cannot store edits, reactions, tags, read markers or per-user settings. Each new feature
so far added its own storage (AsyncStorage JSON blobs for tags, reactions and learning status).
Those blobs are not cleaned up with chats or accounts, bypass the event bus, and cannot become
queryable or syncable.

## Decision

### Classes

| Class | Meaning | Lives in |
|---|---|---|
| A: log-derived | State computed from envelope events in a chat (reactions, shared tags, edits, deletes, renames, membership) | Typed projection tables in the account DB, rebuildable from `raw_messages` |
| B: personal | Per-user state with no shared chat (preferences, learning status, mute, read markers) | `account_settings` / `chat_settings`, synced later through the personal chat |
| C: device-only | Drafts, caches, local reactions and tags in foreign chats, attachment index | Account DB tables or settings flagged device-only |
| D: secrets and registry | Tokens, access tokens, servers, accounts | `SecretStore`, registry |

### Rules

1. Only `src/storage` imports AsyncStorage, localStorage, SecureStore, expo-sqlite or drizzle.
2. Account data lives in the account DB, so it is deleted with the account. The global KV holds app-level data only.
3. Every feature has a port in `src/storage/ports.ts`, a memory and a SQLite implementation, and a shared contract test including the cascade case.
4. Use a typed table when data is relational or queried. Use `account_settings` / `chat_settings` only for scalar values. Each settings key is declared once in a typed registry (class, sync plan, value shape).
5. Every table has a natural key. Writes carry an injected `updated_at`, never `Date.now()` inside storage.
6. Tables keyed by message reference `chats(id)` with `ON DELETE CASCADE`, never `raw_messages`, because `resetChat` deletes and re-inserts messages. Targets are text references (event id or `m<id>`).
7. UI reads data only through hooks that subscribe to `StorageEvents`. Screens do not hold "my data" in component state or import store singletons.
8. A new class A or C feature needs an ADR section. Class B needs a registry entry.
9. Class A data of a strict chat is shared through envelope events (ADR-007). Class B data and everything in foreign chats stays device-local; the UI must not present it as shared.
10. When a foreign chat becomes strict (ADR-007 section 3), its class C rows (local reactions, local tags) become inert: they stay stored and are deleted with the chat and the account, but the UI no longer shows them and no new local write is accepted for that chat. They are not migrated into events, because the device cannot prove who set them or when.

## Enforcement

ESLint `no-restricted-imports` and `no-restricted-globals`, plus `src/__tests__/architecture.test.ts`.
Both carry a list of known violations that may only shrink.

## Consequences

- Message tags, reactions and learning status move from AsyncStorage to typed tables. Existing local data is dropped.
- `local_user_data` in `docs/db-model.dbml` is replaced by `account_settings` and `chat_settings`.
