# ADR-011: Strict chats only, header-only identification

- Status: Accepted
- Supersedes: ADR-007 sections 2 (foreign chats), 3 (upgrade, name header format) and 5 (foreign messages);
  ADR-006 rules 9 and 10
- Related: ADR-007, ADR-009, `docs/envelope-v1.md`
- Exception: ADR-013 adds a separate Main Chat poll for profile pictures.

## Context

The app supported two worlds: strict chats (envelope events) and foreign chats (plain text, chat 0,
local-only reactions and tags). That doubled every path: writing, polling, search, storage, display.
The app is still in development, the servers will be wiped, and no legacy data has to survive.

## Decision

1. **Only strict chats exist.** A chat is ours if and only if its server name is a valid header.
   Every other chat, including chat 0, is ignored: not listed, not polled, not searched, not shown
   in public browsing or invites, regardless of membership.
2. **The header is the whole chat name:** `cc1.<base64url JSON {kind, moderation, name}>`.
   The readable name lives inside the header. Base64url survives server sanitising, so `<`, `>` and
   quotes are allowed in names.
3. **No upgrade.** `chat.upgrade`, `strict_from_id`, `strict_kind` and `strict_moderation` are removed.
   A chat without a header never becomes strict.
4. **No legacy.** No legacy region, no `m<n>` references, no entity decoding, no legacy reply quotes.
5. **Plain rows in a strict chat are hidden** and only counted (`counters.plain`). There is no
   "Fremd-Client" label. Undecodable `cc1.` rows and newer-version rows stay visible as muted lines.
6. **New kind `study-room`.** Study rooms are identified by `kind`, not by a name prefix, so they
   can get their own tab and stay out of the chat list. The name carries exam number, module and
   progress (`src/utils/study-room-name.ts`). Consistency with the server flag: `direct` requires
   `directchat = true`, every other kind requires `false`.
7. **`STRICT_CHATS_ENABLED` is removed.** Strict is the only behaviour.
8. **Local reactions and tags are removed.** Tags and reactions only exist as projected events.
   The `origin` column goes; the database migrations are regenerated from scratch.
9. **Admin unhide is deferred.** Not part of this change.

## Consequences

- Breaking change: all servers and all local databases are wiped before the update.
- Other teams' chats and chat 0 are invisible in this app. This is intended.
- A chat whose header was altered by the server is invisible. The creation check
  (re-read the stored name, delete the chat on mismatch) stays.
- Members cannot see a chat the owner created without a header, and nothing can repair that later.
- Probing for server-side chat-name length limits matters more now: a header name is longer than the
  display name was (about 4/3 of the JSON size, at most roughly 500 characters).
- Follow-up work: storage migration, messaging and UI cleanup, `offline-behaviour.md`,
  and removing the obsolete upgrade manual tests (O-34 to O-40).
