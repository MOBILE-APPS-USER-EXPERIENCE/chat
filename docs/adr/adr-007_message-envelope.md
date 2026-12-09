# ADR-007: Message envelope (client-side events in message text)

- Status: Accepted, partially superseded by ADR-011 (decisions 2 and 5, the upgrade, the header
  format and every foreign-chat or legacy path). The "Implementation status" list below describes
  the state before ADR-011.
- Related: ADR-004, ADR-005, ADR-006, `docs/envelope-v1.md`, `docs/envelope/`
- Exception: ADR-013 defines the Main Chat gallery and profile-image selection events.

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
   Owner-scoped and author-scoped events need no role system. Reactions, reads, tags, joined and
   left need participation, tracked with membership intervals from `joined` and `left` events.
4. **Event ids from the client** (the outbox `clientMessageId`), dedup by `(author, id)`. References
   use event ids, so they work before the server assigns a message id.
5. **Foreign messages stay visible** in strict chats: from participants with a "Fremd-Client"
   label, from non-participants in a collapsed group.
6. **Shared tags** are chat events, like reactions. Personal preferences use a private personal chat.
   Drafts stay device-only.
7. **Deferred:** roles in system chats, avatars, forum threads, encryption. The format
   leaves room: unknown types are tolerated, versions are explicit.

## Implementation status

Verified against the code on 2026-11-30.

Done:

- Codec (`src/envelope/codec.ts`), chat header (`header.ts`), projector (`projector.ts`) and the
  golden vectors (`docs/envelope/vectors.json`, checked by `src/envelope/vectors.test.ts`).
- Outbox events with an optimistic overlay: pending events are appended as virtual rows
  (`appendPendingRows` in `src/messaging/strictChat.ts`), so a pending message, reaction or tag
  shows up before the server echoes it.
- `ChatWriter` (`src/messaging/chatWriter.ts`) routes message, reaction and tag writes: a strict
  chat gets envelope events, a foreign chat keeps the plain-text and local-only paths.
- Strict creation with the name check (`ChatActions.createGroup`/`createDirectChat` plus
  `verifyHeader`), behind `STRICT_CHATS_ENABLED` in `src/config/features.ts`, default off.
- `joined` and `left`: the owner enqueues `joined` after creation, a joining user enqueues it after
  `joinchat`, and `leaveChat` posts `left` before `leavechat`.
- Self-heal: `needsJoinedEvent` (`src/messaging/strictChat.ts`) is applied by `SyncScheduler` after
  every successful cycle for strict chats polled at least once, at most once per chat and account
  session.
- Strict preview, sort, search and unread counts: `ProjectionService` writes the active tags and
  reactions into `message_tags`/`message_reactions` (`origin = 'event'`) and one state row per chat
  into `chat_projection`; `use-chat-previews` reads that row (preview, display name, unread count)
  instead of projecting, `sortChatsByActivity` sorts by its time, and `searchStrictChat` takes tag
  hits from `message_tags` and text hits from the projection. `src/messaging/projectionMemo.ts`
  keeps an LRU of about 8 projections for the account-wide search and the `joined` self-heal, so a
  keystroke does not re-project every strict chat. The chat screen keeps its own live projector,
  because the pending overlay cannot come from tables. The tag filter inside a strict chat filters
  the live timeline by `projection.tags` (`filterTimelineByTag`).
- Edit and delete UI (ADR-008): `ChatWriter.editMessage`/`deleteMessage` send the events,
  `editPendingMessage` rewrites an unsent row in place, and the chat screen offers both actions
  through the options menu, the composer edit mode and the delete confirmation.
- Read markers: `read` events record a member's last read message, while sending a message or
  reaction also advances that member's read position. The chat screen marks unread messages on
  entry and debounces new incoming messages; sent-message ticks turn to the accent when the current
  owner/member roster has read the message.
- Upgrade of an existing chat: `upgradeBlocker` (`src/messaging/strictChat.ts`) decides whether a
  chat may be upgraded, `ChatActions.upgradeChat` posts the `chat.upgrade` event directly (not
  through the outbox, like `left`), and `SyncScheduler.upgradeChat` polls before and after the
  post. From the post until the poll that stores the upgrade, `ChatWriter` refuses every write of
  that chat ("Chat is upgrading"), so no write lands on the wrong side of the strict start. Behind
  `STRICT_CHATS_ENABLED`, `SyncScheduler` upgrades every owned chat automatically once per account
  session, without asking the user; a chat is only marked as handled after a successful post, so a
  skipped or failed chat is retried on the next cycle.

Not done:

- The personal chat is specified but not implemented: nothing creates it and nothing sends
  `preference.set`.
- A strict chat without a state row shows the fallback preview (`firstSeenAt`, "Noch keine
  Nachrichten") and no tag hits in the account-wide search until the rebuild has run. That window
  closes on the next poll or account open; it is accepted rather than papered over with a
  projection in the list or the search.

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
