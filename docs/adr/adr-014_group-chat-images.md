# ADR-014: Group chat images

- Status: Accepted
- Related: ADR-006, ADR-007, ADR-011, [issue #6](https://github.com/MOBILE-APPS-USER-EXPERIENCE/chat/issues/6)

A group owner can publish a PNG image from Chat Info. The app posts an empty-payload
`chat.image` envelope and its photo in one `postmessage` to that group. Readers accept the
event only from the owner recorded by the server, and use the `photoid` on that same row.
The first photo row for each event id wins on retries. The newest accepted event sets the image.

The image is log-derived (ADR-006 class A). Chat List, Chat Header, and Chat Info read the
owner's photo rows from the existing message repository and download the latest image as
needed. Image events have no timeline entry, unread count, or chat preview text. Group owners
can replace their image by choosing another. The server stores earlier attachments and handles
their accessibility under the same rules as other `getphoto` requests.
