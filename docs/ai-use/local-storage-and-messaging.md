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

- Implementing the account-scoped image read-through cache for message, gallery, group and profile
  photos with a 30 MiB decoded-byte LRU budget. Main Chat media events are stored separately to
  rebuild gallery choices offline; event metadata is not bounded by the image-byte budget.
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
- Implementing the global system-chat convention (ADR-013/ADR-014): deriving
  system chats only from the strict header `purpose`, selecting the lowest chat
  id per purpose, reconciling and auto-joining both purposes, projecting
  admin/profile state into typed account tables, and issuing admin/profile
  changes as envelope events through the existing outbox.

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
- Chat-list previews, sort time and display name come from the stored projection state row
  (`chat_projection`), never from the raw rows. A missing or outdated row falls back to
  `firstSeenAt` and "Noch keine Nachrichten" until the rebuild has run.
- A wrong zone shifts displayed clocks by a constant but does not change order or grouping.
- The local cache resets once for a chat whose newest stored message has parseable
  `serverTime` and missing `sentAt`; unparseable time does not cause reset loops.
- Client-side data (ADR-006) is stored in typed tables instead of AsyncStorage blobs:
  `account_settings` and `chat_settings` hold scalar values declared in
  `src/storage/settingsRegistry.ts`, while `message_tags` and `message_reactions` hold one row per
  active tag or reaction. These two tables are written by the projection service only (ADR-011):
  there are no device-local tags or reactions. They reference `chats(id)` with
  `ON DELETE CASCADE` and key their message by the event id, because `resetChat` deletes and
  re-inserts `raw_messages` and the rows must survive that.
- The learning status lives in `account_settings`; the old AsyncStorage blobs are dropped, not
  imported, and `removeLegacyStorage` deletes their keys on startup. The screen reads it through
  `useLearningStatus` and writes through `localData` in `src/messaging/runtime`.
- A chat is ours if and only if its whole server name is a valid header
  `cc1.<base64url {kind, moderation, name}>` (`chatHeaderOf` in `src/envelope`, ADR-011). The sync
  drops every other chat, and chat 0, before `applySnapshot`, so they are never stored, polled,
  listed or searched. Chats are read through the pure projector (`useChatTimeline` loads the chat,
  its members and all rows and runs `projectChat`). That full load is a deliberate interim limit:
  there is no pagination yet, because the projection needs every event in order. The chat-list
  preview and sort time read `chat_projection`; `ProjectionService` writes tags, reactions and that
  state row after every poll that stored rows, after a member change and at account open.
  Account-wide search takes tag hits from `message_tags` and text hits from the projection, with an
  LRU of about 8 projections in `src/messaging/projectionMemo.ts` (key: chat id, chat name,
  highest row id, member key, self userid). The chat screen keeps its own live projector, because
  the pending outbox overlay cannot come from tables. A hit carries the raw row for navigation and
  the projected text in `body`, so the list never shows base64.
- Every write goes through the outbox as an envelope event, so it survives a restart and is
  retried. The event id is the outbox `clientMessageId`, so a retry posts byte-identical text and
  the `(author, id)` dedup of the projector hides the duplicate. Pending events are appended to the
  projection input as virtual rows of the sender (`appendPendingRows`). `ChatWriter` validates and
  hands each write to the outbox; a failed non-message event is reported by a banner above the
  composer instead of a bubble. Rows that are not envelope events (plain text of other clients)
  are hidden and only counted.
- Chats are always created with a header. `ChatActions` builds the name with `strictChatName`,
  re-reads the stored name after the refresh, deletes the chat and reports `StrictHeaderLostError`
  when the server changed it (a chat whose header was lost is not stored at all), and enqueues one
  `joined` event. Joining a chat enqueues `joined` as well; a failing enqueue never fails the
  action, because the next sync self-heals it. Study rooms use the header kind `study-room`.
- Leaving a chat is `ChatActions.leaveChat` (exposed as `syncRuntime.leaveChat`). It posts the
  `left` event through `ChatActionsApi.postText` before it calls `leavechat`, so the membership
  interval closes in the log first; a failing post aborts the leave, and a non-empty outbox for
  that chat is refused with `PendingOutboxError`. The chat screen shows the action as a quiet
  "Verlassen" button for active chats the user does not own, guarded by a `ConfirmDialog`.
- The `joined` self-heal is the pure `needsJoinedEvent` in `src/messaging/strictChat.ts` (last own
  system item missing or `left`, and no queued `joined`), applied by `SyncScheduler` after every
  successful cycle for chats that were polled at least once, at most once per chat and
  account session.
- ADR-013/ADR-014 implement global system chats as client conventions. The sync selects
  `admin` and `profiles` only by strict-header `purpose` and the lowest chat id, reconciles and
  auto-joins missing selected chats, and excludes them from the chat list, invitations, public
  browsing and search. Roles, settings and profile metadata are projected atomically into
  `system_admins`, `system_settings` and `user_metadata`; writes use the existing envelope/outbox
  path. This is not server-enforced access control. Typical image inputs are cropped to a centered
  square and converted to PNG before the `avatar` event is enqueued. The input is limited to 5 MB.
  No shared setting is registered by default: `SYSTEM_SETTINGS` remains empty.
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
