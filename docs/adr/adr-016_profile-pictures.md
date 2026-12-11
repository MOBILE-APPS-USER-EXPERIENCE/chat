# ADR-016: Profile pictures through the Main Chat

- Status: Accepted
- Related: ADR-006, ADR-007, ADR-011, [issue #5](https://github.com/MOBILE-APPS-USER-EXPERIENCE/chat/issues/5)

## Decision

Signed-in users can upload to the shared profile picture catalog in the Theming Builder.
A `gallery.add` event is posted to Main Chat (server chat 0) with the PNG in the same request.
The image id combines the server's author hash and the event id. The photo id comes from that
same row. Only the publisher can remove it from the catalog with a `gallery.remove` event.
Removal does not delete the underlying server attachment.

The Profile screen reads this catalog and sends a `profile.image` event for the chosen image
or the default. The selection applies to the author indicated by the server, and other clients
use it after their next sync. They download a catalog image through `getphoto` when displayed.
An earlier picture from this device can be published from the Builder. Catalog photos and
selection events are visible to users with access to the Main Chat.

The catalog and choices are log-derived (ADR-006 class A). The account runtime holds the cursor,
catalog, selections and downloaded images in memory. It rebuilds from row zero on sign-in and
polls incrementally while in the foreground. Ordinary messages are ignored. Chat 0 stays outside
the chat database, lists, search, unread counts and timeline.
