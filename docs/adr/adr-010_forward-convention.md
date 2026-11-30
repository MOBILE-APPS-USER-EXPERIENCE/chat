# ADR-010: Forwarding messages (client-side text convention)

- Status: Proposed (needs team acceptance in the PR review)
- Related: ADR-007 (message envelope), `docs/openapi.yaml`, `src/utils/forward-text.ts`,
  `src/messaging/forward-message.ts`

## Context

Users want to pass a message on to other chats. `docs/openapi.yaml` has no forwarding. A forward
can only be a new message that the user posts in the target chat.

## Decision

1. **Format.** The forwarded text starts with a prefix that names the original author:

   ```text
   [fwd:<name of the original author>] <text>
   ```

   The prefix is defined once in `src/utils/forward-text.ts`; building and parsing live only
   there. The name is cleaned (no `]`, no line breaks, at most 60 characters).
2. **Transport.** One new message per target chat through the existing outbox
   (`chatWriter.sendMessage`). In a strict chat the text travels inside an ordinary `message`
   event (ADR-007), in other chats as plain text. No new envelope event type is needed.
3. **What is forwarded.** The text as the source chat shows it now: the newest edit, never a
   deleted message, never an event that is not a message (edit, delete, reaction, question, vote).
   A question from a study room is forwarded as a normal message. Forwarding a forward keeps the
   original author and never nests the prefix.
4. **Display in this app.** The prefix is never shown. The bubble gets a slightly darker colour
   (theme key `forwardedBubble`) and the label "↪ Weitergeleitet von <name>" above it. Chat list
   previews show the text without the prefix.
5. **Forwarded messages cannot be edited**, only deleted.
6. **Privacy.** Forwarding from a private chat (private group or direct chat) into a public chat
   asks first: "Diese Nachricht stammt aus einem privaten Chat. Trotzdem weiterleiten?"

## Honest limits

- **The author name is only a label.** Anyone can write `[fwd:Anna] …`; this app cannot prove
  that Anna wrote the text.
- Other chat clients show the prefix as normal text.

## Alternatives considered

- **A `forwardedFrom` field in the `message` event.** Would hide the prefix in other strict-chat
  clients too, but changes the envelope (ADR-007) and does not work in foreign chats.
- **Plain copy without a label.** Rejected: readers would think the forwarder wrote the text.
