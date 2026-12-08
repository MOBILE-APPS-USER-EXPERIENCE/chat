# ADR-013: Global system chats identified by purpose

- Status: Accepted, partially implemented
- Related: ADR-011, ADR-014, `docs/envelope-v1.md`

## Context

The app needs two shared, log-derived system chats: `admin` for administrator roles and settings,
and `profiles` for profile data. A display name is not a reliable identifier, so system-chat
identity must be part of the strict header.

## Decision

1. **Identify by header purpose.** A system chat is identified by its header `purpose`, never by
   its server-side name. The supported purposes are `admin` and `profiles`.
2. **Auto-join both.** Every client joins the selected `admin` and `profiles` system chats.
3. **Lowest id wins.** If more than one valid system chat exists for a purpose, clients use the
   one with the lowest server chat id. Other duplicates are not automatically deleted, merged or
   repaired.
4. **No squatting guard.** The app does not reserve a purpose or verify that a creator is entitled
   to claim it. First setup must therefore happen in a controlled network: one client signed in
   with the intended admin account creates both system chats before access is opened.
5. **Hide system chats everywhere.** The selected system chats are excluded from the chat list,
   invitations, public browsing and search, regardless of membership.
6. **Owner loss resets admin state.** If the owner of the `admin` chat is lost and that chat must
   be recreated, the new chat starts with its owner as the initial administrator. Role grants in
   the lost chat do not carry over.

## Honest limits

- System-chat identity, auto-joining, role checks and hiding are client conventions, not server
  access controls. A token holder can post to a chat by id, and clients cannot prevent other
  clients from reading its log.
- A controlled first setup reduces the chance of an unintended lower-id chat winning; it is not
  a technical reservation or a guarantee against a malicious or misconfigured client.
- If duplicate chats exist, the lowest-id rule can select the unintended chat. The app does not
  provide a recovery or squatting-detection mechanism.
