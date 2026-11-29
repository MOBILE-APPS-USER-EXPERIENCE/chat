# ADR-008: Questions and upvotes in study rooms (client-side convention)

- Status: Proposed (needs team acceptance in the PR review)
- Related: ADR-006 (edit), ADR-007 (delete), AGENTS.md ("Features beyond the API"),
  `docs/openapi.yaml`, `src/utils/message-actions.ts`, `src/utils/study-room-questions.ts`,
  `src/utils/study-room-name.ts`

## Context

In study rooms (chats named with the `[Lernraum]` prefix) students ask the same question several
times. A lecturer or tutor should see the most important open questions without scrolling. The
idea: an author marks their own message as a question, others upvote it, the question with the
most votes is pinned at the top of the chat.

`docs/openapi.yaml` has no votes, reactions, pins or message metadata. ADR-006 requires an ADR
for every new event type inside the message `text`. This ADR adds four event types.

## Decision

1. **Format.** Each event is an ordinary text message, sent with `postmessage` to the same chat:

   ```text
   [question:<id>]     mark message <id> as a question
   [unquestion:<id>]   take the mark back
   [upvote:<id>]       vote for question <id>
   [unvote:<id>]       take the vote back
   ```

   `<id>` is the `id` of the original message in that chat (see ADR-006). The prefixes are
   defined once in `src/utils/message-actions.ts`, next to the edit and delete prefixes.
   Building and parsing live only there.
2. **Only in study rooms.** The app offers these actions, the vote button and the pin only in
   chats recognised by `parseStudyRoomName` (`src/utils/study-room-name.ts`). Like all action
   messages they are hidden in every chat.
3. **Rules** (evaluated in `src/utils/study-room-questions.ts`, in message `id` order):
   - `[question]` / `[unquestion]` count only from the author of the original message
     (same `userid`, case-insensitive) and only if they are newer than the original.
     The newest one wins.
   - `[upvote]` / `[unvote]`: per person only the newest state counts, so nobody votes twice.
     Votes by the author of the question are ignored.
   - Votes stay attached to the message: unmarking and marking again keeps them.
   - Deleted messages (ADR-007) are no questions. Edited questions (ADR-006) show the newest text.
   - Action messages, deleted messages and unknown ids can never be questions.
4. **Display in this app.**
   - Questions get a small label "Frage" and an upvote button (arrow up + count) under the text.
     On own questions the button only shows the count.
   - The question with the most votes is pinned under the chat header (ties: the older question).
     "Alle Fragen (n)" lists all questions sorted by votes. No questions, no pin.
   - Tapping a pinned question jumps to it with the existing jump-to-message function.
   - The chat list preview stays empty when the newest message is one of these events.
5. **Optimistic state and errors.** The event is queued in the existing outbox and counted at once.
   If sending fails, it no longer counts and the chat shows an error with "Erneut versuchen".
   Offline, it stays in the outbox until the connection is back.

## Honest limits (to be stated in UI/docs where relevant)

- **Not secure, not enforced.** Anyone can send these texts with another client or the API.
  The rules above only decide what this app shows. Vote counts are not tamper-proof.
- Other chat clients without this convention show `[upvote:42]` etc. as normal messages.
- Each device counts only the messages it has stored locally. A device that has not loaded an old
  question yet does not count it, so two devices can briefly show different pins.
- Every vote is a message on the server. Many votes make the chat history long for other clients.

## Alternatives considered

- **Local-only votes** (like the existing local emoji reactions). Rejected: the point is that
  everybody sees the same count and pin.
- **Readable messages ("👍 +1 für die Frage von …").** Work in every client, but this app could
  not reliably count them and they clutter the chat.
- **Server feature.** Not available.

## Consequences

- There are now six event types in `text` (edit, delete and the four here). Further ones still
  need their own ADR.
- Changing the format means changing `src/utils/message-actions.ts` and this ADR. Old events in
  the old format would then show as normal messages.
