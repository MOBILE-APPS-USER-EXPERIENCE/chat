# Forum design note (#57, #58, #59)

The forum ADR and envelope documentation were drafted with AI assistance from the agreed
requirements. Forum headers identify independent public chats; forum membership follows the
existing chat action and event path. Post events are projected against server chat ownership.
The post body must be acknowledged before the feed event is queued, so interruption before
publication leaves at most a hidden orphan. Forum votes extend the existing vote event and
outbox overlay; their score is projected from locally stored rows. A foreground-only feed queue
uses the shared request gate to refresh public post chats, including unjoined ones. Feed scores
are unknown until the post chat has been polled. Forum posts and votes are class A (log-derived,
ADR-006); the approved account-wide and per-post polling timestamps are class C device-only
settings using existing repository ports. All visibility, votes and moderation are client
conventions, not server-enforced rules.

The forum feed exposes voting on each loaded post, joining its post chat before a first vote when
necessary. Scores include pending local votes; posts not yet polled do not have a known score or
vote target. Post discussions use a forum-specific card presentation while reusing the existing
message actions and outbox.
