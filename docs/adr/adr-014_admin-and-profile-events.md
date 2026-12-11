# ADR-014: Administrator and profile events

- Status: Accepted and implemented
- Related: ADR-013, `docs/envelope-v1.md`

## Context

The `admin` system chat carries administrator roles and shared settings. The `profiles` system
chat carries user status, bio and avatar data. These are envelope events in an append-only server
log, not server-enforced account fields.

## Decision

### Events and authority

An event is interpreted only in the system chat matching its purpose. Authority is evaluated from
the event author's server userid and the projected state immediately before that event.

| Event | Purpose | Effect and authority |
|---|---|---|
| `role.grant` | `admin` | Grants administrator status to the target userid. The author must already be an administrator. |
| `role.revoke` | `admin` | Revokes administrator status from the target userid. The author must already be an administrator; the owner's administrator status cannot be revoked. |
| `registry.set` | `admin` | Sets a value for an existing registered setting. The author must be an administrator, and the value must pass that entry's type and validation rules. |
| `registry.set` with key `appearance` | `admin` | Publishes shared colors, button styles and corner radii. Clients apply the latest value during sync. |
| `profile.set` | `profiles` | Sets the author's own status and/or bio. Another user's profile cannot be changed through this event. |
| `avatar` | `profiles` | Sets the author's own avatar using the image attached to the event row. |

All administrators have equal authority: any administrator can grant or revoke any non-owner
administrator, and no administrator has a higher rank than another. The system-chat owner is an
administrator and cannot be demoted.

### Profile and avatar limits

- Status is limited to 80 UTF-16 code units.
- Bio is limited to 500 UTF-16 code units.
- An avatar input can be any typical image type supported by the image picker.
- The client crops the input to a centered square and converts it to PNG before sending.
- The processed avatar must be no larger than 5 MB.

### Extendable settings registry

Settings are defined by typed entries in an extendable client registry. Each entry specifies its
value type and validation rules. Adding a supported setting means extending that registry;
`registry.set` can set registered values but cannot define arbitrary keys or types at runtime.
One possible registered key is support_url, whose value would be a URL; this is illustrative, not
a required built-in setting.

The built-in `appearance` setting contains shared light and dark color palettes for text,
backgrounds, surfaces, errors and forwarded-message bubbles, plus button styles and corner radii.
Accent contrast is derived automatically. Light/dark/system mode and text scale remain device-only
preferences and are not included in the published setting. Version 2 settings remain readable and
receive the default color overrides.

## Honest limits

- These events and their authority rules are conventions interpreted by compliant clients. The
  server does not enforce administrator roles, profile ownership or field limits.
- Profile updates are self-only in this client convention; administrators do not get an override
  to edit another user's profile or avatar.
- The server log and attached avatar files are not private or tamper-proof. Hiding system chats in
  the app is not access control, and other clients may not interpret these events.
