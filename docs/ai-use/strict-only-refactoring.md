# AI Use Case: Refactoring to strict chats only (ADR-011)

## Context

The app supported two worlds: strict chats (envelope events, ADR-007) and foreign chats (plain
text, chat 0, local-only reactions and tags). Every layer carried both paths. The project was
still in development and the servers were to be wiped, so the foreign-chat support, the upgrade
mechanism and all legacy handling could be dropped in one breaking change.

## How AI was used

A chat assistant planned and carried out the refactoring together with the team, step by step.
The team supplied the repository files for each step, and the assistant returned changed files,
edit lists and new tests.

1. **Plan.** The assistant drafted a plan from the ADRs and the repository tree: what to remove,
   which areas are affected, the order of the work and the open decisions. The team answered the
   decisions (header only, no upgrade, no legacy, hide plain rows, defer the admin view).
2. **Design.** The assistant compared keeping the readable name next to the header with putting it
   inside the header. The team chose the name inside the header and a new header kind `study-room`.
3. **Implementation in six steps.** Each step was reviewed and applied by the team:
   - ADR-011, the spec, the envelope codec and projector, and the golden vectors
   - storage: schema, fresh migration, repositories, contract tests
   - storage tests and messaging: sync filter, chat actions, writer, outbox, scheduler
   - UI, hooks and utils: chat list, chat screen, search, study rooms
   - cleanup of the plain outbox path and updates to the docs
   - fixing the compile errors and failing tests that remained
4. **Agent prompt.** For the last failing tests the assistant wrote a short prompt for a coding
   agent with the new rules (header-only chats, hidden plain rows, event-only writes).

## Key decisions made by the team

- Only chats with a valid header exist for the app. Chat 0 and foreign chats are dropped at the
  sync boundary and are never stored, polled or shown.
- No upgrade of existing chats and no legacy support, because the servers and local data are wiped.
- Plain rows inside a chat are hidden and only counted.
- Study rooms are identified by the header kind, not by a name prefix.
- The admin view of hidden chats is deferred.

## Limits and responsibility

- The assistant could not run code. Typecheck and tests were run by the team, and the failures
  they reported led to follow-up fixes (test fixtures, tag contract, scheduler tests).
- Some files were edited from partial views (edit lists instead of full files). The team merged
  these by hand and owns the result.
- Several details were not checked by the assistant, for example the vector test against the new
  header shape and the `study-room-questions` test, which was fixed from compiler messages only.
- Manual tests (O-45 to O-47 in `docs/offline-behaviour.md`) are still to be done on web and Android.

AI output was reviewed and iterated with human feedback; it was not accepted automatically. The
team owns the resulting implementation and the remaining technical decisions.
