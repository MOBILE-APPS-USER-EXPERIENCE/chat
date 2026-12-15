# ADR-018: Attachments in regular messages

- Status: Accepted
- Related: ADR-006, ADR-007, ADR-011, [issue #55](https://github.com/MOBILE-APPS-USER-EXPERIENCE/chat/issues/55)

A normal `message` accepts one photo and one file, with an optional caption.
Filenames go in `payload.attachments`. The client sends each file in the corresponding
`postmessage` field, alongside the envelope, with the existing event id. Attachment IDs
come from `photoid` and `fileid` on the same server row. The client never uses envelope
metadata as a server ID. Existing text messages and text edits keep their wire format.

The outbox stores the prepared binary as a data URI in its existing attachment columns.
A retry sends the same data and event id. SQLite cascades delete queued attachments
when their chat or account is removed. Received IDs stay in the existing raw message log
(ADR-006 class A). Saving a photo uses the per-account image cache first and requests `getphoto`
on a cache miss. Saving a file requests `getfile`. The app hands the bytes to the browser download
or writes them to a directory selected on the device.
The app does not open or execute downloaded files.

Photos are converted to PNG and limited to 1 MiB. Other files are sent up to 4 MiB.
The profile/gallery and group-image events retain their own paths.
