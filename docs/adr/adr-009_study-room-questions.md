# ADR-009: Questions and upvotes in study rooms

- Status: Proposed (needs team acceptance in the PR review)
- Related: ADR-007 (message envelope), ADR-008 (edit and delete), `docs/envelope-v1.md`,
  `src/utils/study-room-name.ts`

## Context

In study rooms (chats whose header kind is `study-room`) students ask the same question
several times. Tutors should see the most important open questions without scrolling. The idea:
Tutors should see the most important open questions without scrolling.
The idea: an author marks their own message as a question, other participants upvote it, and the question
with the most votes is shown at the top of the chat.

The server has no votes, pins or message metadata. ADR-007 defines how such client features travel
as envelope events in strict chats. Study rooms are created as strict chats.

## Decision

1. **Two new event types** in the envelope (`docs/envelope-v1.md` section 4), modelled on
   `reaction`:

   | Type | Payload | Authority | Effect |
   |---|---|---|---|
   | `question` | `target: Reference`, `active: boolean` | author equals the target's author | Marks or unmarks the target as a question. The last event wins. |
   | `vote` | `target: Reference`, `active: boolean` | participant at row, not the target's author | Sets the vote of `(target, author)`. The last event wins. |

   Both are valid only when the target is a message row with a lower id. Deleted messages are no
   questions. Votes are counted on any target, but only shown for active questions.
2. **No pin event.** `pin` is reserved in ADR-007. The top question is computed from the votes:
   most votes first, ties go to the older question.
3. **UI only in study rooms.** The events are valid in every chat with a header, but this app
   offers "Als Frage markieren", the vote button and the top question only in chats whose header
   has `kind: "study-room"` (ADR-011). Other chats ignore them in the UI.
4. **Sending** goes through the outbox like every event (ADR-007 section 5): it shows at once as an
   optimistic overlay and is sent when online.

## Honest limits

- **Not secure, not enforced.** Anyone with API access can post events; the rules only decide what
  this app shows. Vote counts are not tamper-proof.
- Older versions of this app and other clients hide unknown event types and count them
  (ADR-007), so they show no questions and no votes.
- Each device counts only the log it has stored.

## Alternatives considered

- **Old `[question:<id>]` text convention** (first draft). Rejected: replaced by the envelope.
- **Reusing `reaction` with a special emoji.** Rejected: an emoji cannot express "only the author
  marks" and "no own votes", and it would show as a reaction chip in other strict chats.
- **A `pin` event.** Rejected: reserved in ADR-007, and the top question follows from the votes.
