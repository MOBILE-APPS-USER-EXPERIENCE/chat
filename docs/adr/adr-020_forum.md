# ADR-020: Forums, posts and votes

- Status: Proposed; forum creation and discovery in #57, posts in #58, votes in #59
- Extends: ADR-011 chat kinds, ADR-009 votes and ADR-007 event rules
- Related: ADR-006, `docs/envelope-v1.md`

## Context

Users need multiple public forums with separately readable discussions. The server has no forum,
thread, voting or moderation primitives. Forum data is class A (ADR-006): it is derived from
headers and projected events, not from new tables, settings or device-only state.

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

Forum-post chats are excluded from the generic 30-second joined-chat polling rule. In #57 only
header recognition, forum feed polling and this exclusion are implemented; post-chat score
polling and its queue are follow-up work.

## Honest limits

These are client conventions, not server-enforced rules. Votes can be forged by anyone with API
access. Other clients do not show posts as forum posts. Delete only hides; original server data
remains readable. Scores depend on what each device has polled.

## Alternatives rejected

- One global feed: independent forums are required and no global winner should be selected.
- A new vote event type: extending `vote` keeps existing ADR-009 upvotes compatible.
- Forum id in the post chat header: the link would break if a forum chat were duplicated or
  recreated. The link instead lives in the feed event.
