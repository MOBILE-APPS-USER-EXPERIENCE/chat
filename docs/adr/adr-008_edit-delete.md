# ADR-008: Edit and delete of own messages

- Status: Accepted, adapted by ADR-011 (every chat is a chat with a header; there is no foreign-chat path)
- Related: ADR-006, ADR-007, ADR-011, `docs/envelope-v1.md`, `docs/offline-behaviour.md`

## Context

The server has no edit and no delete: a posted message is immutable and stays readable for every
client that can read the chat. Users still expect to correct a typo and to remove a message they
sent by mistake.

ADR-007 already defines the wire format for both actions: an `edit` event carries
`{target, text}`, a `delete` event carries `{target}`, and the projector applies them to the target
message. What was missing was the client side: a way to send the events, a way to change a message
that is still in the outbox, and a UI that offers both actions.

Two cases have to be told apart:

- **Sent message.** It is in the log, so only a new event can change what other clients show.
- **Unsent message.** It is an outbox row. Rewriting the row is cheaper and produces no extra
  request, but the row may already be on the server (a failed attempt, or a retry in flight).

## Decision

1. **Sent messages become events.** `ChatWriter.editMessage` and `ChatWriter.deleteMessage` send an
   `edit` or `delete` event through the outbox, so both survive a restart and are retried like any
   other write. They refuse a read-only chat and every target that is not an event id, because the
   projector cannot apply an event to a row that has no event id.
2. **Unsent messages are rewritten in place.** `ChatWriter.editPendingMessage` decides by the outbox
   row: it rewrites the stored `message` event while the row is untouched (`pending`, no attempt
   yet), so the event id, the `replyTo` and the rest of the payload survive. Once the row failed or
   was attempted, the text may already be on the server, so an `edit` event targeting the row's
   event id is queued instead. A row that is being sent right now reports `busy`, a row that is
   gone reports `gone`.
3. **Deleting an unsent message discards it.** The existing outbox discard removes the row, so
   nothing is posted. Deleting a sent message sends the `delete` event.
4. **Authority is the same as in the projector.** Only the author may edit. The author may delete,
   and so may the owner of a chat whose header says `moderation: true`. The predicates live in
   `src/utils/message-actions.ts` and are used by the UI; the projector checks the same rule again,
   so a hand-crafted event from another client is rejected there.
5. **The UI is honest about the limits.** The delete confirmation says that the message is hidden in
   this app only, that the text stays readable on the server and that foreign clients keep showing
   it. The moderation variant says that a foreign message is being deleted. Nothing in the UI claims
   that an edit or a delete is enforced or secure.
6. **Edit mode lives in the composer.** Starting an edit prefills the composer, shows a banner with
   the original text and turns the send button (and Enter on web) into "save". Saving is disabled
   while the text is unchanged or empty. The draft that was in the composer is kept and restored on
   cancel and on save. Starting a reply or a tag edit cancels edit mode.
7. **Only live event messages get the actions.** A deleted message and a message that is being sent
   offer neither action. A read-only chat (left or deleted) offers no actions at all.

Alternatives rejected, bullet "Editing a sent message by rewriting the stored row" stays.

## Alternatives rejected

- **A bracket convention in the message text** (`[edit:<id>] neuer Text`, `[delete:<id>]`), applied
  by every client that knows it. Rejected: it needs a second parser next to the envelope codec, it
  cannot carry a structured target, it collides with ordinary text that happens to look like a
  marker, and it would have to be migrated into the envelope format later anyway. ADR-007 already
  defines the events, so a second convention would be a competing format.
- **Editing a sent message by rewriting the stored row.** Rejected: the row is the server's copy.
  Rewriting it locally would desynchronise the log and be undone by the next poll.
- **Deleting a sent message by removing the local row.** Rejected: the next poll brings it back, and
  other clients never learn about it.
- **A hard delete on the server.** Not possible: the API has no delete endpoint.
- **Editing a failed row in place.** Rejected: the attempt may have reached the server, so the old
  text could already be in the log. An `edit` event is the only way to be sure the final text wins.

## Consequences

- **Hide-only.** A delete hides the message in this app. The server keeps the text, and any client
  that does not know the envelope format keeps showing it. The UI says so.
- **Duplicate on timeout (D1).** A message whose request timed out may be on the server although the
  row still looks unsent. Editing such a row queues an `edit` event instead of rewriting it, so the
  final text wins; but if the original request never arrived, the edit targets an event that does not
  exist and the projector rejects it. The row then stays failed and the banner offers "Verwerfen".
  This is the reason for the `attempts > 0` branch: it trades a possible rejected edit for a
  guaranteed no-duplicate outcome.
- **Discarding a referenced pending row is open.** A queued `edit` or `delete` event that targets a
  pending row keeps its target string after the row is discarded. The projector rejects the event
  because the target does not resolve, so nothing breaks, but the outbox keeps a row that can never
  succeed until the user discards it. A follow-up should drop dependent events together with their
  target.
- **No edit history.** The projection applies the last `edit` event; earlier texts are not kept.
- **Request volume.** Every edit and delete is one request, like a message. The client request
  limiter applies.
