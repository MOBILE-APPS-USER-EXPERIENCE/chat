# ADR-019: QR invite lobby

Status: Proposed

## Context

The server supports public chats, chat membership, invites and message rows, but has no invite
links or QR mechanism. A QR code must therefore coordinate a short-lived public lobby chat using
only existing API commands.

## Decision

- The owner creates a public headerless chat named `ccqr-lobby`.
- Headerless chats are not stored or projected by the normal strict-chat sync.
- The owner keeps the lobby id and nonce only in memory.
- The QR payload is `ccqr1.` plus base64url of fixed-key JSON:
  `{"l": lobbyId, "c": chatId, "n": nonce, "u": normalizedServerUrl, "t": clippedChatName}`.
- The scanner joins the lobby, posts an envelope event `lobby.join` directly, and never uses the
  outbox. The payload contains the target chat id and a SHA-256 proof:
  `ccqr1:<lobbyId>:<chatId>:<nonce>:<serverRowUserhash>`.
- The owner recomputes the proof with the server-assigned `userhash` from the message row.
- Valid requests are invited once per session, with a 30-invite limit.
- The lobby is active for 5 minutes, with a 30-second grace period after screen close, code end,
  or foreground loss. App return after grace deletes the lobby.

## Honest limits

The code can be photographed or forwarded while displayed. It is not an enforced capability:
the lobby is public and readable by any client. The owner app must remain open and in the
foreground for polling. Flooding is possible. The owner's clock decides the grace period. A
duplicate or late invite may appear in the Invites tab. If the owner device dies before cleanup,
the lobby can leak until the next once-per-account-session orphan cleanup.

## Data classification

Lobby id, nonce, countdown state and handled-request state are ADR-006 class C, in-memory only.
No table, setting or KV key is added.
