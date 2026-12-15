# Chat

Eine Chat-App für den HSE-PHP-Chatserver. Die App wird mit Expo SDK 58,
React Native 0.88, TypeScript, Tamagui und expo-router für Android, iOS und Web
entwickelt.

## Lokal starten

Abhängigkeiten aus dem Lockfile installieren:

```sh
npm install
```

Entwicklungsserver:

```sh
npm start
npm run android
npm run ios
npm run web
```

Die statische Web-Ausgabe wird über nginx mit den COOP/COEP-Headern aus
`nginx.conf` ausgeliefert.

## Serverauswahl

Beim ersten Start werden der HSE-Server und ein Backup-Server in die lokale
Serverliste aufgenommen. Auf dem Anmeldebildschirm kann ein registrierter
Server ausgewählt werden. Über „Eigenen Server hinzufügen“ lässt sich eine
URL eingeben; der Server wird auf Erreichbarkeit geprüft und erst nach Erfolg
zur Liste hinzugefügt und ausgewählt. Eine automatische Failover-Auswahl gibt es
nicht.

Die API-Spezifikation liegt in `docs/openapi.yaml`. Das PHP-Backend ist nicht Teil
dieses Repositories.

## Ersteinrichtung

Starte den Server zunächst in einem kontrollierten Netzwerk, in dem nur die
verantwortlichen Personen Zugriff haben. Melde dich auf genau einem Client mit dem
vorgesehenen Admin-Konto an und erstelle dort beide System-Chats. Prüfe anschließend
im Admin-Bildschirm, dass dieses Konto als Owner angezeigt wird. Öffne den
Serverzugang erst, wenn beide Chats erstellt und der Owner geprüft wurden.

## Zugangstoken

Der HSE-Server ist durch ein Apache-Gate geschützt, das bei jeder Anfrage den
Header `X-Access-Token` erwartet. Fehlt das Token oder ist es falsch, antwortet
das Gate mit einer HTML-Seite und HTTP 403 – dieselbe Antwort wie bei einem
überschrittenen Anfragelimit. Das Token wird deshalb einmal pro Server in der App
eingetragen (Anmeldebildschirm oder Profil) und im SecretStore gespeichert; es
gehört zum Server, nicht zum Konto, und bleibt nach Logout und Löschen des
Kontos erhalten. Für die lokale Entwicklung kann es in `.env.development.local`
vorbelegt werden (siehe `.env.example`); diese Datei wird nur von
`npx expo start` gelesen und landet nicht im Produktions-Export.

## Implementierte Funktionen

- Anmeldung und Registrierung.
- Logout und Accountlöschung.
- Chatliste mit gespeicherten Chats und Vorschauen.
- Chatbildschirm mit gespeichertem Verlauf, Textversand und Outbox-Zuständen.
- Erstellung öffentlicher und privater Gruppenchats sowie direkter Chats.
- Einladen von registrierten Personen.
- Ansicht für Einladungen mit Annehmen und Ablehnen.
- Öffentliche Chats suchen und beitreten.
- Öffentliche Foren erstellen, finden und beitreten; Beiträge folgen in #58.
- Offline-Lesen gespeicherter Daten, lokale Outbox und automatischer Retry:
  [Offline-Verhalten](docs/offline-behaviour.md).
- Reaktionen, Tags und Antworten. In normalen Chats bleiben sie auf dem Gerät; in
  strikten Chats werden sie als Ereignisse im Nachrichtentext geteilt (Format:
  [docs/envelope-v1.md](docs/envelope-v1.md)). Strikte Chats entstehen über das
  Seed-Skript `docs/envelope/seed-strict-chat.mjs` oder dadurch, dass die App
  einen eigenen Chat umwandelt (siehe unten).
- Bearbeiten und Löschen eigener Nachrichten in strikten Chats sowie das
  Bearbeiten und Verwerfen noch nicht gesendeter Nachrichten in jedem Chat
  ([ADR-008](docs/adr/adr-008_edit-delete.md)). Löschen blendet die Nachricht nur
  in dieser App aus: Auf dem Server bleibt der Text lesbar, Fremd-Clients zeigen
  sie weiter. In einem moderierten Chat darf der Owner auch fremde Nachrichten
  ausblenden.
- Strikte Chats gibt es hinter einem Feature-Flag: Die App legt sie nur an, wenn
  `STRICT_CHATS_ENABLED` in `src/config/features.ts` wahr ist (Standard: falsch).
- Ist das Flag an, wandelt die App jeden Chat, den der Nutzer besitzt, beim Sync
  automatisch und ohne Nachfrage in einen strikten Chat um. Das ist nicht
  rückgängig zu machen. Es ist nur eine Konvention dieser App: Der Server
  erzwingt nichts, ältere Nachrichten bleiben normaler Text, und andere Apps
  zeigen die Ereignisse als unlesbaren Text. Lokale Tags und Reaktionen des
  Chats bleiben auf dem Gerät gespeichert, werden aber nicht mehr angezeigt.
- Chat verlassen und Chat löschen auch aus der Chatliste (nach links wischen auf dem
  Handy, ⋯-Menü überall) und aus den Chat-Infos. Verlassen (nur Mitglieder, nur
  online) nutzt `leavechat`; danach bleibt der Chat schreibgeschützt in der Chatliste
  („Nicht mehr Mitglied“), bis man ihn selbst löscht. Auch öffentliche Chats, die der
  Server danach wieder als „nicht beigetreten“ listet, merkt sich die App dafür lokal
  (Chat-Einstellung `left`, nur dieses Gerät). Beim Löschen entfernt der Ersteller
  den Chat und seine Nachrichten auf dem Server für alle. Mitglieder verlassen den
  Chat beim Löschen. In beiden Fällen werden die lokalen Chatdaten einschließlich
  des Verlaufs entfernt; bereits auf anderen Geräten gespeicherte Daten bleiben dort.
  Ausstehende Nachrichten müssen zuerst gesendet oder verworfen werden.
- Chat-Infos (Tippen auf den Chatnamen im Chat): Initialen-Avatar, Name,
  Öffentlich/Privat/Direktchat, Mitgliederzahl, Mitglieder (Du, Ersteller, dann
  alphabetisch) und Eingeladene. Eine Beschreibung gibt es nicht, weil der Server
  kein Feld dafür hat.
- Fragen und Upvotes in Lernräumen: Eigene Nachrichten lassen sich im Menü „Als Frage
  markieren“, andere Mitglieder upvoten sie mit ↑. Die Frage mit den meisten Stimmen
  steht oben im Chat, „Alle Fragen (n)“ zeigt alle. Das sind die Envelope-Events
  `question` und `vote` ([ADR-009](docs/adr/adr-009_study-room-questions.md)); sie sind
  **nicht fälschungssicher**, und andere Apps zeigen sie nicht an.
- Startseite mit drei Kacheln über der Chatliste: **Vorlesung**, **Labor für die Module** und
  **Prüfungsvorbereitung** (Lernräume). Bei Vorlesung und Labor wählt man Studiengang und Modul;
  die Auswahl merkt sich die App pro Kachel (Kontoeinstellung `course_selection`). „Hauptchat
  öffnen“ tritt dem einen Hauptchat des Moduls bei oder legt ihn an, wenn es noch keinen gibt.
  Im Labor gibt es zusätzlich Laborgruppen, die man erstellen und denen man beitreten kann; der
  Labor-Hauptchat verlinkt sie mit „Laborgruppen“. Alles ist nur eine Namenskonvention
  (`[Vorlesung] SWB · AlgoDat`, `[Labor] SWB · AlgoDat · Gruppe A`,
  [ADR-011](docs/adr/adr-011_course-chats.md)): Der Server prüft nichts, und legen zwei Personen
  gleichzeitig einen Hauptchat an, gibt es zwei – die App nimmt dann den mit der niedrigeren ID.
- Termine in Labor-Chats (Hauptchat und Laborgruppen): Oben im Chat steht der nächste Termin
  mit Datum, Uhrzeit und Restzeit („in 2 T 3 Std“, überfällige rot). „📌“ öffnet alle Termine;
  jedes Mitglied kann Termine anlegen, bearbeiten, als erledigt markieren und löschen. Datum und
  Uhrzeit wählt man per Tippen (Heute/Morgen/In 1 Woche, feste Uhrzeiten, ◀ ▶). Jeder Termin gehört
  zu dem Chat, in dem er angelegt wurde. Es ist das Envelope-Event `reminder`
  ([ADR-015](docs/adr/adr-015_lab-reminders.md)): **keine Benachrichtigung** zur Uhrzeit (die API
  hat kein Push), und jedes Mitglied kann jeden Termin ändern.
- Berechtigungen (Profil → Berechtigungen) für Galerie/Fotos, Standort, Mikrofon und Dateien:
  „Nicht erlaubt“, „Nur einmal“, beim Standort zusätzlich „Während der Nutzung der App“, und
  „Immer“. Ist nichts festgelegt, fragt die App vor dem Bild, der Datei, dem Standort, der
  Sprachaufnahme oder dem Speichern eines Anhangs. „Nur einmal“ gilt für genau diese Aktion,
  „Während der Nutzung“ bis zum nächsten App-Start, „Immer“ bis man es ändert. Gespeichert wird nur
  „Nicht erlaubt“ und „Immer“ (Kontoeinstellung `permissions`, nur dieses Gerät, ADR-006 Klasse C).
  Das ist eine App-Ebene vor der Berechtigung von Gerät bzw. Browser: Die fragen beim ersten Mal
  zusätzlich, und dort abgelehnte Zugriffe ändert man in den Geräte- oder Browsereinstellungen.
- Nachrichten weiterleiten (Menü → „Weiterleiten“): an einen oder mehrere eigene Chats,
  als neue Nachricht über die Outbox. Weitergeleitet wird der aktuelle Text; gelöschte
  Nachrichten nicht. Diese App zeigt „↪ Weitergeleitet von <Name>“ über einer etwas
  dunkleren Blase; weitergeleitete Nachrichten kann man nicht bearbeiten. Aus einem
  privaten Chat in einen öffentlichen fragt die App vorher nach. Client-Konvention
  `[fwd:<Name>] <Text>` ([ADR-010](docs/adr/adr-010_forward-convention.md)): Der Name ist
  nur ein Label, und andere Apps zeigen den Präfix als Text.
- Gruppenbilder ändern Chat-Ersteller über „Chat-Infos“. Mitglieder sehen das Bild nach der
  Synchronisierung in der Chatliste und im Chat-Header. [ADR-014](docs/adr/adr-014_group-chat-images.md)

- Normale Nachrichten können ein Bild und eine Datei enthalten, auch ohne Begleittext. Anhänge
  lassen sich in der Nachricht herunterladen und speichern. [ADR-015](docs/adr/adr-015_message-attachments.md)

Umgesetzt sind QR-Einladungen mit Öffnen, Scannen und Einladungs-Wartezustand. Push-Nachrichten bleiben offen.

## Architektur

- `src/app/` enthält Expo-Router-Routen, einschließlich Authentifizierung,
  Tabs, Chatansicht, Einladung und Erstellung neuer Chats.
- `src/api/` enthält den zustandslosen HTTP-Client und die API-Services.
- `src/session/` verwaltet Server, Accounts, Anmeldung, Logout und
  Sitzungswiederherstellung.
- `src/storage/` verwaltet Registry, Secrets, SQLite pro Account und den
  Web-Memory-Fallback.
- `src/messaging/` enthält Outbox, Polling, Sync-Zyklen und Chat-Aktionen.
- `src/hooks/` und `src/utils/` liefern lokale UI-Lesezugriffe und
  gemeinsame Logik.

## Prüfungen

```sh
npm test
npm run lint
npx tsc --noEmit
```

Automatisierte Tests liegen neben den implementierten Modulen und prüfen unter
anderem Storage-Verträge, Outbox-Retry, Sync-Zyklen, Session-Verhalten und
Zeitumrechnung. Sie richten sich nicht gegen das echte Backend.

## Dokumentation

- Regeln für Mitwirkende: [AGENTS.md](AGENTS.md)
- Architekturentscheidungen: [docs/adr/](docs/adr/)
- KI-gestützte Entwurfsdokumentation: [docs/ai-use/](docs/ai-use/)

## Mitarbeit & KI-Nutzung

- Regeln für Menschen und KI-Agenten: [`AGENTS.md`](AGENTS.md)
- Architekturentscheidungen: `docs/adr/`
- Dokumentation KI-gestützter Entwürfe: `docs/ai-use/`


## Definition of Ready

Eine Story darf in den Sprint, wenn:

- sie als User Story formuliert ist (Rolle, Ziel, Nutzen),
- prüfbare Akzeptanzkriterien hat, auch für Laden, leer und Fehler,
- Abhängigkeiten und API-Endpunkte bekannt sind,
- sie in einen Sprint passt und schätzbar ist.

## Definition of Done

Eine Story ist fertig, wenn:

- alle Akzeptanzkriterien erfüllt sind,
- sie per Pull Request kam und reviewt wurde,
- sie auf Gerät oder Emulator und im Web läuft,
- Laden, leer und Fehler umgesetzt sind,
- das Issue auf „Done“ steht.
