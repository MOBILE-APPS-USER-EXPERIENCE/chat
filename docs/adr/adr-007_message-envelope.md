# ADR-007: Message envelope (client-side events in message text)

- Status: Accepted
- Related: ADR-004, ADR-005, ADR-006, `docs/envelope-v1.md`, `docs/envelope/`

## Context

The server cannot edit or delete messages, store reactions, tags, read markers or chat metadata.
Users expect these features, and the goal is that signing in on a new device shows the same data.
Client conventions must therefore travel through the server as message text. Other teams use the
same HS server and chat 0, so our events must not appear in chats we do not control.

Probes on the HS server (2026-11-27) showed: anyone with a token can post to any chat, authors
cannot be forged, chat names are immutable, text is sanitised (tags stripped, quotes entity-encoded),
there is no practical length limit, and a request limit exists (HTML 403, size unknown).

## Decision

1. **Wire format:** `cc1.` plus base64url of a JSON object `{id, type, payload}`. Full key names.
   Base64url survives the server's sanitisation unchanged. The prefix carries the format version.
2. **Per-chat mode:** a chat is strict only if its name starts with a valid header
   `[cc1.<json>] Name` (set atomically by `createchat`) or its owner posted a valid upgrade event.
   Foreign chats and chat 0 stay plain and never carry events.
3. **Authority from server facts:** author from the row, owner and participants from `getchats`.
   Owner-scoped and author-scoped events need no role system. Reactions, tags, joined and left need
   participation, tracked with membership intervals from `joined` and `left` events.
4. **Event ids from the client** (the outbox `clientMessageId`), dedup by `(author, id)`. References
   use event ids, so they work before the server assigns a message id.
5. **Foreign messages stay visible** in strict chats: from participants with a "Fremd-Client"
   label, from non-participants in a collapsed group.
6. **Shared tags** are chat events, like reactions. Personal preferences use a private personal chat.
   Drafts stay device-only.
7. **Deferred:** roles in system chats, receipts, avatars, forum threads, encryption. The format
   leaves room: unknown types are tolerated, versions are explicit.

## Alternatives rejected

- Hex encoding: twice the size, no benefit over base64url.
- A header event instead of a name header: two requests, so a crash leaves a chat without header.
- Events in all chats, or one global system chat for everything: breaks other teams' chats, and one
  trusted global account is a single point of failure.
- Hiding all non-matching rows: hides other teams' messages and our own bugs.

## Consequences

- All edit, delete, reaction and tag features are conventions, never enforced. The UI says so.
- A chat's data depends on the projection. Bugs are fixed by rebuilding derived tables.
- Hermes support for `TextDecoder` and `atob` is unverified, so the codec carries its own base64url
  and UTF-8 code.
- Moderation, system chats and roles need follow-up ADRs.
- Existing reply markdown quotes are legacy text. New replies use `replyTo`.
- Request volume rises (joined, reactions, tags). A client request limiter is required.
