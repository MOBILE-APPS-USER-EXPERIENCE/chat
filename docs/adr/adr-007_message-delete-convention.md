# ADR-007: Deleting sent messages (client-side convention)

- Status: Proposed (needs team acceptance in the PR review)
- Related: ADR-006 (editing sent messages), AGENTS.md ("Features beyond the API"),
  `docs/openapi.yaml`, `src/utils/message-actions.ts`

## Context

Users want to remove a message they sent by mistake. The server cannot delete single messages:
`docs/openapi.yaml` only has `deletechat` (the whole chat, owner only), `deleteuser` (a whole
account, admin key) and `clear` (all data, admin key). ADR-006 requires a separate ADR for every
new event type inside the message `text`. This ADR is that decision for exactly one event type:
a delete. It reuses the identifiers and rules of ADR-006.

## Decision

1. **Format.** A delete is an ordinary text message, sent with `postmessage` to the same chat:

   ```text
   [delete:<id>]
   ```

   `<id>` is the `id` of the original message in that chat (unique within the chat, see
   ADR-006). The prefix `[delete:` is defined once, as a constant in
   `src/utils/message-actions.ts`, next to the edit prefix. Building and parsing live only there.
2. **Validity.** A delete is applied only if
   - the original message with that `id` exists in the same chat,
   - the delete has the **same `userid`** as the original (other deletes are ignored and hidden),
   - the delete's own `id` is greater than the original's,
   - the original is a normal message, not an edit or delete message.
3. **Delete wins.** A deleted message stays deleted. Edits of it (ADR-006), earlier or later,
   are ignored. Deleted messages cannot be edited or deleted again.
4. **Display in this app.**
   - Delete messages are never shown as their own bubble.
   - The original is replaced by a grey, italic placeholder "Diese Nachricht wurde gelöscht".
     The time stays.
   - The chat list preview shows "Nachricht gelöscht", not `[delete:…]`.
   - The message search does not return deleted messages, edit messages or delete messages.
5. **Unsent messages** (still in the outbox) are removed from the outbox with the existing
   discard function. No delete message is sent; the server never sees the text.
6. **Only own messages** can be deleted.
7. **Confirmation.** Before deleting, the app asks with the existing confirmation dialog and says
   honestly what happens: "Nachricht löschen? Das kann nicht rückgängig gemacht werden. Die
   Nachricht wird nur in dieser App ausgeblendet; auf dem Server und in anderen Apps bleibt sie
   lesbar."

## Honest limits (to be stated in UI/docs where relevant)

- **This is not a real deletion.** The original text stays on the server and in the local
  database of every device. Anyone with another client or direct API access can still read it.
- Other chat clients without this convention show the original message and `[delete:42]` as a
  normal message.
- Quotes of the message in replies (`> Name · Text`) are separate messages and stay unchanged.
- Messages are loaded page by page. An original appears only once its page is loaded; its
  delete message is newer and therefore always loaded together with or before it.
- A delete message that never reaches the server stays in the outbox with the existing outbox
  error states ("Erneut versuchen").

## Alternatives considered

- **Local-only hiding.** Rejected: the author would believe the message is gone for everyone.
- **Human-readable notice ("🗑️ Ich habe meine Nachricht gelöscht").** Works in every client, but
  this app could not hide the original.
- **`deletechat` for single messages.** Not possible: it deletes the whole chat.
- **Server endpoint.** Not available; the only way to really remove the text.

## Consequences

- Together with ADR-006 there are now two event types in `text`. Any further one (e.g.
  reactions) still needs its own ADR.
- If the team changes the format, only `src/utils/message-actions.ts` and this ADR change.
  Old deletes in the old format would then show as normal messages.
