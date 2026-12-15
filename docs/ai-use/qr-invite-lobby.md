# QR invite lobby

This change adds a client-only lobby handshake over existing `createchat`, `joinchat`,
`postmessage`, `getmessages`, `invite` and `deletechat` commands. It does not change the server
API. Lobby state is in memory, and the `lobby.join` envelope event is documented in ADR-019.
