# ADR-013: Reminders in lab chats (envelope event `reminder`)

- Status: Proposed (needs team acceptance in the PR review)
- Related: ADR-007 (message envelope), ADR-009 (same pattern for questions), ADR-012 (course
  chats), `docs/envelope-v1.md` section 4, `src/utils/lab-reminders.ts`

## Context

Lab groups need to see their next deadline ("Abgabe Versuch 2", "Präsentationstermin") at a
glance. `docs/openapi.yaml` has no reminders, no pinned messages and no push. Everybody in the
chat must see the same reminders, so they cannot be local data (ADR-006): they have to travel in
the chat itself.

## Decision

1. **New envelope event `reminder`** with the full state of one reminder:

   ```text
   reminder { rid, title (1..80), due (Unix ms), note? (..300), state: open | done | deleted }
   ```

   `rid` is a new id per reminder; every later change repeats it. The last event per `rid` wins.
   `deleted` removes it for everybody. The event is never shown as a message.
2. **Who may.** Every participant of the chat at that row may create, change, finish or delete a
   reminder (team decision: lab groups manage their dates together). Outsiders are rejected.
3. **Assignment.** A reminder belongs to the chat it was posted in. The lab main chat and each
   lab group therefore have their own reminders.
4. **Where in the UI.** Only lab chats (ADR-012: main chat and groups) show the pinned banner
   under the header: the next open reminder that is not due yet, otherwise the one that became
   due last, with date, time and countdown. "Termine" lists all, with add, edit, done and delete.
5. **Simple input.** Date and time are picked by taps (Heute / Morgen / In 1 Woche, fixed times,
   ◀ ▶ in days and 15-minute steps). No date picker package.

## Honest limits

- **No notification.** The app does not remind anybody at the due time; there is no push in this
  API. The banner is only visible when the chat is open.
- **Not protected.** Every member can change or delete every reminder.
- The countdown uses the clock and time zone of each device.
- The projector accepts `reminder` in every chat; only the UI limits it to lab chats.

## Alternatives considered

- **Separate events (`reminder.create`, `.edit`, `.done`).** Rejected: one full-state event with
  "last wins" is simpler and matches `question`/`vote`.
- **Pinning a normal message.** Rejected: a message has no due time and no done state.
