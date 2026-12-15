# Forum design note (#57, #58)

The forum ADR and envelope documentation were drafted with AI assistance from the agreed
requirements. Forum headers identify independent public chats; forum membership follows the
existing chat action and event path. Post events are projected against server chat ownership.
The post body must be acknowledged before the feed event is queued, so interruption before
publication leaves at most a hidden orphan. Votes and scores remain for #59. All visibility
and moderation are client conventions.
