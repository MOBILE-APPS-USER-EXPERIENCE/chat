# ADR-020: Forums, posts and votes

- Status: Proposed, pending team acceptance; forum creation and discovery in #57, posts in #58,
  votes and score polling in #59
- Extends: ADR-011 chat kinds, ADR-009 votes and ADR-007 event rules
- Related: ADR-006, `docs/envelope-v1.md`

## Context

Users need multiple public forums with separately readable discussions. The server has no forum,
thread, voting or moderation primitives. Posts and votes are class A (ADR-006): they are derived
from headers and projected events. Only score-poll timing is device-only class C state.

## Decision

### Chats and discovery

Extend ADR-011 with kinds `forum` and `forum-post`. Both require `directchat = false` and the
normal non-system header name and moderation rules. A forum is a public chat with header
`{kind: "forum", moderation: boolean, name}`. Any user can create a forum; names need not be
unique and there is no lowest-id selection. Users browse public forums and join using `joinchat`
followed by a `joined` event, as for public groups.

Forum chats appear only in the Forum area. Forum-post chats appear in no chat list, picker,
public browse, invite list or search. These are client visibility rules, not access controls.

### Posts and comments (#58)

A feed row `forum.post` has payload `{chat: positive integer, title: string, preview: string}`.
Title has 1..100 UTF-16 units and preview 0..300 UTF-16 units. It is valid only in a forum
feed and only when `chat` identifies a known `forum-post` chat whose server owner equals the
event author. Reject the event in other chat kinds and when the referenced chat or owner does
not meet these conditions. The link to the post chat lives in this feed event.

Extend `delete` so its target can also be an earlier `forum.post` row. Its author may hide it;
the forum owner may also hide it when the forum header has `moderation: true`. Deletion only
hides the row in this client. Comments are plain `message` events with `replyTo`.

### Votes (#59)

Extend the existing `vote` payload with optional `value: 1 | -1`. Missing means `+1`, preserving
ADR-009 votes. Score is upvotes minus downvotes. An author cannot vote on their own message.
The last event for `(target, author)` wins; `active: false` removes the vote.

### Polling

The target schedule for #58/#59 is:

1. An open post chat is polled every 5 seconds, only that post chat.
2. An open forum feed is polled every 5 seconds.
3. A joined feed that is not open follows the existing 30-second rule.
4. Post chats of the open feed may be polled for scores at most once per 10 minutes per post
   chat, with a 30-second gap between post-chat polls. Drop the queue when the feed closes.
5. Unjoined forums are not polled and have no counts.

Forum-post chats are excluded from the generic 30-second joined-chat polling rule. The score
queue reads public post chats of the joined open feed, including ones the reader has not joined.
It is subject to the shared request gate and its access-denied backoff. An unpolled score is
unknown, not zero; the feed displays it as `–` and sorts it after known scores.

Score-poll attempt timestamps are device-only class C data (ADR-006). The last global attempt
is a scalar account setting; the last attempt per post is a scalar chat setting that is deleted
with the chat. They are stored before a score request starts and again after it completes, so
failed attempts and the global gap survive restarts when account storage is persistent. The web
memory fallback loses them when the page is reloaded.

### Probe result

On 2026-12-15, a probe against the backup server (`https://api.chat.throin.de`) found that
`getmessages` returned HTTP 200 and the seeded message for both a public chat and a private
chat when the reading account had neither joined nor been invited. This describes the tested
server, not an access-control guarantee for other servers.

## Honest limits

These are client conventions, not server-enforced rules. Votes can be forged by anyone with API
access. Other clients do not show posts as forum posts. Delete only hides; original server data
remains readable. Scores depend on what each device has polled.

## Alternatives rejected

- One global feed: independent forums are required and no global winner should be selected.
- A new vote event type: extending `vote` keeps existing ADR-009 upvotes compatible.
- Forum id in the post chat header: the link would break if a forum chat were duplicated or
  recreated. The link instead lives in the feed event.
