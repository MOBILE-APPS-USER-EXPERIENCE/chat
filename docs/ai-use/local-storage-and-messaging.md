# AI Use Case: Local Storage, Sessions and Messaging

## Context

The app targets iOS, Android and web and uses a fixed HTTP chat server. The
project needs local persistence, secure token storage on mobile, polling and
eventually offline message sending. The server is used as provided; features
such as E2EE and message events are planned separately.

## How AI was used

The team used a chat assistant to discuss requirements, compare storage options,
design interfaces and break the work into implementation steps. The assistant
also prepared prompts for an AI coding agent or chatbot and helped review their
reports.

AI-assisted work included:

- Designing a per-account local database and separating the API client, session,
  storage repositories and messaging layers.
- Implementing in-memory repositories and tests, followed by an
  `expo-sqlite` and Drizzle spike, migrations and SQLite repositories.
- Designing mobile secret storage with `expo-secure-store` and an interim web
  implementation using `localStorage`.
- Implementing session and server selection, removing silent failover between
  independent server instances.
- Developing message polling, local chat and message reads, and the initial
  chat screens.
- Implementing and integrating the issue-38 text outbox: enqueue,
  pending/sending/failed states, linear backoff, stuck-send recovery, discard
  and immediate flush. Automated outbox tests cover state transitions and
  retry behavior; the team still owns manual offline/device verification.
- Implementing storage fallback decisions and server URL/time handling:
  step 8.x covers per-account SQLite, web memory fallback and cache reset;
  step 9a covers server validation and explicit custom-server selection.
- Implementing step 9b/9c chat actions and invitations: group/direct creation,
  inviting, public browsing/joining and invite accept/reject; chat snapshots
  and invitations are read from local storage, while actions remain network calls.
- Adding a shared FIFO request gate for sync, chat actions and outbox sends, capped at three request starts per second.
  HTTP 403 responses with the generic invalid-response message trigger an escalating probe backoff and an `access_denied` sync status; login, logout and ping remain ungated.
- Implementing time display: server wall-clock `time` is converted to epoch
  `sentAt` through a per-server zone map, with a 24-hour `formatClock`.

The team also made changes independently, including UI improvements, temporary
server selection and web hosting configuration. AI output was reviewed and
iterated on with human feedback; it was not accepted automatically.

## Key decisions and limitations

- The initial database stores data supported by the API. E2EE, shared events
  and forum-like chats are deferred.
- Web SQLite depends on browser capabilities and hosting configuration. A
  memory-only fallback is available when persistent storage cannot be opened.
- Web `localStorage` is an insecure interim location for tokens. The local
  database is not encrypted.
- The server does not return a message ID when sending or support a client
  idempotency key. Retrying an uncertain send can therefore create duplicates.
- The outbox sends rows per chat in enqueue order, blocking later rows in that
  chat until earlier rows succeed or become retryable; duplicate risk is unchanged.
- Chats omitted from `getchats` are retained locally and become read-only. When
  a chat with a stored message cursor returns no messages from the cursor probe,
  it is marked gone; non-empty replies keep it as a readable chat the user may
  have left. Present snapshots clear the gone marker, and no chat is purged
  automatically.
- A `postmessage` 458 marks its outbox row failed with a far-future retry time,
  marks the chat gone, and leaves later rows of that chat blocked until the
  failed row is discarded.
- Sending is claimed atomically: `markSending` accepts both pending and failed rows,
  returns whether it transitioned a row, and prevents discarded or already-sending
  rows from being posted.
- A timeout on `postmessage` can abort a request after the server has already stored it, so an automatic retry may create a duplicate; the default timeout is slightly larger for binary requests but the accepted duplicate risk remains unchanged.
- Public-chat browsing and joining is a separate planned feature that can later
  be reused for laboratory groups; it does not itself implement their
  course-to-subgroup relationship.
- Invitations and public-chat browsing are local reads of the account's chat
  snapshot. The selectors only show invited rows or unjoined public,
  non-direct chats, and accept, reject and join remain network actions in
  `ChatActions`; each action refreshes the local chat snapshot afterward.
- Chat creation and invitations use `ChatActions` on the messaging runtime.
  `refreshChats()` waits for an active sync cycle and then refreshes only the
  chat snapshot; refresh failures do not undo a successful server creation.
  Direct-chat names are display names only: the server receives the combined
  name, while the local UI resolves the other participant from chat members and
  profiles and keeps the chat name unchanged.
- Sent times convert server wall-clock `time` to epoch `sentAt` using a per-server
  zone map, while server id remains the only basis for message order.
- Chat-list previews read one highest-id message per chat with a repository-level
  query, while storage events reload previews when any message or chat snapshot changes.
- A wrong zone shifts displayed clocks by a constant but does not change order or grouping.
- The local cache resets once for a chat whose newest stored message has parseable
  `serverTime` and missing `sentAt`; unparseable time does not cause reset loops.
- Client-side data (ADR-006) is stored in typed tables instead of AsyncStorage blobs:
  `account_settings` and `chat_settings` hold scalar values declared in
  `src/storage/settingsRegistry.ts`, while `message_tags` and `message_reactions` hold one row
  per active tag or reaction. Every tag and reaction row carries an `origin` of `event` (written
  by the envelope projector in a strict chat) or `local` (written by the user in a foreign chat,
  device-only), and all rows of one chat share the same origin. These tables reference
  `chats(id)` with `ON DELETE CASCADE` and key their message by a text reference (event id or
  `m<serverId>`) rather than an integer message id, because `resetChat` deletes and re-inserts
  `raw_messages` and the rows must survive that.
- Tags, reactions and the learning status now live in those typed tables; the old AsyncStorage
  blobs are dropped, not imported, and `removeLegacyStorage` deletes their keys on startup. The
  chat screen reads tags and reactions through `useChatData`, the learning status through
  `useLearningStatus`, and both write through `localData` in `src/messaging/runtime`.
- Strict chats are detected from the chat-name header only (`chatHeaderOf` in `src/envelope`):
  a valid `[cc1.<base64>] Anzeigename` header whose kind matches the `directchat` flag, and never
  chat 0. A strict chat is read through the pure projector (`useChatTimeline` loads the chat,
  its members and all rows and runs `projectChat`), so the UI shows the projected timeline,
  reactions and tags instead of the raw rows. That full load is a deliberate interim limit: there
  is no pagination for strict chats yet, because the projection needs every event in order.
  Writes in a strict chat go through `ChatWriter` as envelope events, never as a local write, so
  the origin rule of ADR-006 stays intact. The chat-list preview and the sort time of a strict
  chat no longer project the chat: `ProjectionService` writes the active tags and
  reactions into `message_tags`/`message_reactions` (`origin = 'event'`) and one state row per
  chat into `chat_projection` (version, highest projected id, member key, preview, display name),
  and `use-chat-previews` reads that row. A missing or stale row falls back to `firstSeenAt` and
  "Noch keine Nachrichten" until the rebuild emits `StorageEvents.emitChatData`. Account-wide
  search takes tag hits from `message_tags` and text hits from the projection, and
  `src/messaging/projectionMemo.ts` keeps an LRU of about 8 projections keyed by chat id, chat
  name, highest row id, member key, `strictFromId` and self userid, so a keystroke does not
  re-project every strict chat. The chat screen keeps its own live projector, because the pending
  outbox overlay cannot come from tables. `searchStrictChat` matches the term against the
  projected text and the tag rows of the chat, which finds edits and tags but never deleted
  messages, base64 noise or reaction rows. A hit carries the raw row for navigation and the
  projected text in its new `body` field, so the result list never shows base64. The tag filter
  inside a strict chat filters the live timeline by `projection.tags` (`filterTimelineByTag`), so
  a pending tag change is visible immediately and no query is needed.
- Every write of a strict chat goes through the outbox, so it survives a restart and is retried
  like a plain message. The event id is the outbox `clientMessageId`, so a retry posts
  byte-identical text and the `(author, id)` dedup of the projector hides the duplicate. Pending
  events are appended to the projection input as virtual rows of the sender
  (`appendPendingRows`), which is how a pending bubble, reaction or tag shows up before the
  server echoes it. `ChatWriter` in `src/messaging/chatWriter.ts` routes each write: a strict chat
  (detected by `chatHeaderOf` only) gets envelope events, a foreign chat keeps the plain-text and
  local-only paths, and `LocalDataService` refuses local tags and reactions in a strict chat.
  The chat screen wires the composer, replies, reactions and tags to `chatWriter`; a failed
  non-message event is reported by a banner above the composer instead of a bubble.
- Strict chat creation and membership announcements are implemented but off by default
  (`STRICT_CHATS_ENABLED` in `src/config/features.ts`). When the flag is on, `ChatActions` builds
  the name with `strictChatName` (sanitised display name plus header), re-reads the stored name
  after the refresh, deletes the chat and reports `StrictHeaderLostError` when the server changed
  it, and enqueues one `joined` event through the outbox. Joining a strict chat enqueues `joined`
  as well; a failing enqueue never fails the action, because the next sync self-heals it.
- Leaving a chat is `ChatActions.leaveChat` (exposed as `syncRuntime.leaveChat`). In a strict chat
  it posts the `left` event through `ChatActionsApi.postText` before it calls `leavechat`, so the
  membership interval closes in the log first; a failing post aborts the leave, and a non-empty
  outbox for that chat is refused with `PendingOutboxError` (those rows would be sent after
  `left`). A foreign chat only calls `leavechat`. The chat screen shows the action as a quiet
  "Verlassen" button next to the invite action for active chats the user does not own, guarded by
  a `ConfirmDialog`.
- The `joined` self-heal is the pure `needsJoinedEvent` in `src/messaging/strictChat.ts` (last own
  system item missing or `left`, and no queued `joined`), applied by `SyncScheduler` after every
  successful cycle for strict chats that were polled at least once, at most once per chat and
  account session.
- Upgrade detection is a poll-time step, not a separate scan. `findUpgrade` in
  `src/envelope/findUpgrade.ts` returns the valid owner `chat.upgrade` with the lowest server id
  (same validation as the projector: decodable, `chat.upgrade`, author is the owner, kind matches
  `directchat`, chat id not 0, owner known). `pollChat` runs it only for chats that are not strict
  yet and passes the result to `MessageRepository.appendBatch`, which writes it on the chat row in
  the same transaction as the messages. The first upgrade wins and is never overwritten; a
  snapshot never touches it, `resetChat` clears it and `purge` removes it with the row. The three
  columns (`strict_from_id`, `strict_kind`, `strict_moderation`) are local state, so the chat
  becomes strict without reopening it. `strictInfoOf` prefers a valid name header over the stored
  upgrade. Sending an upgrade event is not implemented yet.
- Edit and delete (ADR-008) reuse that write path instead of adding a second one. A sent message
  becomes an `edit` or `delete` event through `ChatWriter`; an unsent row is rewritten in place by
  `ChatWriter.editPendingMessage`, which keeps the event id and the `replyTo` of the stored
  `message` event, and only queues an `edit` event once the row failed or was attempted (the text
  may already be on the server). Deleting an unsent row is the existing outbox discard. The
  predicates that decide which row offers which action are pure functions in
  `src/utils/message-actions.ts` (`canEditStrictItem`, `canDeleteStrictItem`, `isEditChange`,
  `editTargetOf`, `deleteTargetOf`), so the UI and the tests share one rule; the projector checks
  the same authority again. The composer holds the edit mode (`useMessageEdit`), the confirmation
  and the retry live in `useMessageDelete`, and the draft that was in the composer is kept in a ref
  and restored on cancel and save. Nothing here is enforced by the server: a delete hides the
  message in this app only, and the confirmation text says so.

## Verification and responsibility

AI-generated code and recommendations require human review and testing. Some
steps were checked with automated tests, typechecking and linting; reports from
chatbots without repository access were proposals and could not independently
verify their code. Web storage and login were verified manually on Chrome and
Firefox (also with COOP/COEP) and on Android; iOS was not tested (no hardware).

The team owns the resulting implementation, acceptance criteria and remaining
technical decisions.
