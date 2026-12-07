# ADR-011: Lecture and lab chats (client-side name convention)

- Status: Proposed (needs team acceptance in the PR review)
- Related: `src/utils/study-room-name.ts` (same idea for study rooms), ADR-006 (client data),
  `src/utils/course-chat-name.ts`, `src/messaging/course-chat.ts`

## Context

The home screen gets three tiles: Vorlesung, Labor für die Module and Prüfungsvorbereitung.
Lecture and lab chats belong to a degree program (Studiengang) and a module. `docs/openapi.yaml`
has no field for either: a chat only has a name, a visibility and the direct-chat flag. The server
also has no unique names and no sub-chats.

## Decision

1. **Name convention** for public group chats, defined only in `src/utils/course-chat-name.ts`:

   ```text
   [Vorlesung] <Studiengang> · <Modul>            main lecture chat
   [Labor] <Studiengang> · <Modul>                main lab chat
   [Labor] <Studiengang> · <Modul> · <Gruppe>     lab group of that module
   ```

   Studiengang and Modul come from the existing lists in `src/utils/learning-status.ts`.
   Lecture chats have no groups. In strict chats the convention is read from the display name.
2. **One main chat per module (get-or-create).** "Hauptchat öffnen" uses the known chat with the
   lowest id, joins it if needed, and creates it only when none is known. A request per name runs
   only once at a time on this device.
3. **Lab groups** are separate public chats whose name adds the group. They are listed on the lab
   screen, which the lab main chat links to with the header button "Laborgruppen".
4. **Remembered choice.** The chosen Studiengang + Modul per kind is stored in the account setting
   `course_selection` (ADR-006 class B), e.g. `{ vorlesung: { studyProgram, module }, labor: … }`.

## Honest limits

- The server does not enforce anything. Anyone can create a chat with such a name, and the
  assignment to Studiengang/Modul is only a label.
- "Only one main chat" is best effort: two people who create it at the same moment get two chats.
  The app then uses the lower id for everybody; the other chat stays on the server.
- A lab group is linked to its module only by name, not by a parent chat id.

## Alternatives considered

- **Parent chat id in the group name.** Rejected: if the main chat is duplicated, groups would
  split between the two main chats. Program + module is stable.
- **A list of courses from the server.** Not available in the API.
