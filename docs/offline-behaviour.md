# Offline-Verhalten

## Funktionsmatrix

| Funktion | Funktioniert offline? | Mechanismus |
|---|---|---|
| Web-App-Shell starten | Ja nach dem ersten Online-Aufruf | Der Service Worker speichert den statischen Export und verwendet die gespeicherte `index.html` für Offline-Navigationen. |
| Gespeicherte Chats lesen | Ja | Lokale Chatliste aus der per-Account-SQLite-Datenbank bzw. im Web-Fallback aus dem Speicher |
| Gespeicherte Nachrichten lesen | Ja | Lokale Nachrichtenliste pro Chat aus `raw_messages`; der Chatbildschirm fordert keine Serverantwort für einen bereits gespeicherten Verlauf |
| Gespeicherte Profile lesen | Ja | Lokale Profiltabelle und Chat-Mitglieder werden aus dem Account-Storage gelesen |
| Cached photos and avatars | Yes, while retained | Message photos, gallery images, group images and profile avatars use an account-wide photo cache; uncached images show a placeholder. |
| Save a photo | Yes, while cached | Saving reads the cache first; an offline cache miss reports `Bild ist offline nicht verfügbar.` Files and voice still need a server download. |
| Globale System-Chats lesen | Ja | `admin`-Rollen/Einstellungen und `profiles`-Status/Bio/Avatar werden aus den lokalen Projektionstabellen `system_admins`, `system_settings` und `user_metadata` gelesen |
| System-Chats automatisch beitreten | Nein für die Serveraktion | Die Erkennung durch den Header `purpose` und das Beitreten der niedrigsten Chat-ID laufen beim erfolgreichen Sync-Chat-Snapshot; offline werden keine neuen Mitgliedschaften angelegt |
| Admin-Rollen und Profilereignisse ändern | Ja, Speicherung garantiert; Versand wird nachgereicht | `role.grant`, `role.revoke`, `registry.set`, `profile.set` und `avatar` werden als Outbox-Ereignisse gespeichert und später gesendet |
| System-Chats anzeigen | Nie | Die ausgewählten Chats mit `purpose = admin` bzw. `profiles` werden durch `purpose`, nicht durch den Namen, ausgeblendet. Sie erscheinen weder online noch offline in der Liste, Einladungen, öffentlicher Suche/Browsing, Nachrichtensuche oder anderen Chat-Auswahlen. |
| Nachricht schreiben | Ja, Speicherung garantiert; Versand wird nachgereicht | Nachricht wird in den Outbox-Speicher geschrieben und später gemeinsam mit Sync-Zyklen oder unmittelbar nach dem Einreihen gesendet |
| Ungesendeter Entwurf | Ja, pro Chat | Der Composer-Text wird in der gerätegebundenen Einstellung `chat_settings.draft` gespeichert und beim erneuten Öffnen des Chats wiederhergestellt; nach erfolgreichem Senden wird er gelöscht |
| Chat erstellen | Nein für die Serveraktion | `createGroup`/`createDirectChat` ruft den Server synchron auf; offline gibt es einen Netzwerkfehler und keine lokale Optimierung |
| Einladen | Nein für die Serveraktion | `invite` ruft den Server synchron auf; offline gibt es einen Netzwerkfehler |
| Chat löschen | Owner oder lokal als beigetreten markiert: nein; sonst lokal | Owner löschen den Chat auf dem Server, Mitglieder verlassen ihn; danach werden lokale Chatdaten entfernt. Ausstehende Outbox-Zeilen verhindern das Löschen. Der Serverstatus wird bei aktiver lokaler Mitgliedschaft zuerst geprüft. |
| Einladung annehmen/öffentlichen Chat beitreten | Nein für die Serveraktion | `joinChat` ruft den Server synchron auf; die lokale Chatliste wird nur nach einer erfolgreichen oder serverseitig abgelehnten Serveraktion aktualisiert |
| Einladung ablehnen | Nein für die Serveraktion | `rejectInvite` ruft den Server synchron auf; die lokale Liste bleibt offline unverändert |
| Anmeldung | Teilweise: gespeicherte Sitzung wird offline wiederhergestellt | Beim Start werden Account, Server und Token aus dem lokalen Registry-/Secret-Storage wiederhergestellt, ohne Netzwerkprüfung. Eine neue Login-/Registrierungsanfrage benötigt den Server |
| Abmelden | Ja lokal | Logout löscht den lokalen Token und die aktive Account-Auswahl; die Serverabmeldung läuft offline nur als 5-Sekunden-Best-Effort |
| Server hinzufügen | Auswahl/Registrierung nur nach Erreichbarkeitstest | Eine eingegebene URL wird geparst und per `ping` geprüft; nur ein erreichbarer Server kann hinzugefügt und ausgewählt werden |
| Chatübergreifende Suche | Ja | Texttreffer aus der gespeicherten Projektion, Tag-Treffer aus `message_tags`; kein Netzwerk nötig |
| Tag-Filter im Chat | Ja | Filtert die laufende Projektion des geöffneten Chats; wartende Tag-Änderungen aus der Outbox wirken sofort |
| QR-Einladung erstellen/scannen | Nein für Serveraktionen | Lobby-Erstellung, Beitritt, Lobby-Nachricht und Einladungsabfrage benötigen eine aktive Serververbindung; kein lokaler Versand |
| Create or join a forum | No for the server action | Like public groups, creation and joining call the server; a network failure is shown and no local membership is invented. |
| Browse saved forums | Yes, from the last local snapshot | Joined forums and known public forums are displayed in the Forum area; forum and post chats are hidden from ordinary lists and search. |
| Create a forum post | No | The post chat and header check require the server; the feed event is queued only after the body is confirmed. An interruption can leave an invisible orphan chat. |
| Read a saved forum feed or post | Yes | The feed is projected from locally saved events and chat snapshots; previously joined post chats retain their saved messages. |
| Join a post and comment | Join: no; comment: yes after joining | Joining requires the server. Comments are `message` events with `replyTo`, queued through the outbox. |
| Hide a post | Yes, queued | A `delete` event hides the feed row in this app; the original server data remains. |
| Vote on a post or comment | Yes after joining the post | A `vote` event is queued through the outbox and applied optimistically; failed changes can be discarded. Votes are client conventions, not protected or enforced. |
| Forum feed scores and sorting | Yes, for previously polled post chats | Scores are projected from local rows; `–` means never polled. Best sorts unknown scores last. Scores can be incomplete or forged. |

Quellen: [src/messaging/outboxService.ts](/src/messaging/outboxService.ts), [src/messaging/chatActions.ts](/src/messaging/chatActions.ts), [src/session/sessionService.ts](/src/session/sessionService.ts), [src/hooks/use-messages.ts](/src/hooks/use-messages.ts).

## Outbox-Lebenszyklus

Eine Zeile hat einen der Zustände `pending`, `sending` oder `failed`.

- Jede Zeile ist der fertige Wire-Text genau eines Ereignisses (ADR-011). Beim Einreihen wird die Ereignis-ID als lokale ID verwendet und die Zeile mit `createdAt` als `pending` gespeichert.
- `drain()` liest fällige Zeilen alters- und reihenfolgenorientiert, zuerst nach `createdAt` und dann nach Datenbank-Reihenfolge.
- Vor dem eigentlichen Versand geht eine Zeile von `pending` oder `failed` auf `sending`.
- Bei Erfolg wird die Zeile gelöscht. Danach wird für denselben Chat eine sofortige Einzelabfrage gestartet, damit die bestätigte Servernachricht den Optimismus-Eintrag möglichst bald ersetzen kann.
- Bei einem Fehler wird `attempts` erhöht und die Zeile auf `failed` gesetzt. Der nächste Versuch liegt linear bei `attempts * 2 s`, begrenzt auf höchstens 30 s.
- Es gibt kein Attempt-Limit: eine Nachricht bleibt bis zum Erfolg oder bis zum manuell bestätigten Verwerfen in der Warteschlange.
- Das Aufteilen nach Chats funktioniert als Sperre: Jede Chat-ID blockiert spätere Zeilen desselben Chats, solange eine Zeile `sending` ist oder ein aktueller `failed`-Termin noch in der Zukunft liegt. Andere Chats werden weiterhin verarbeitet.
- Bei einem Netzwerkfehler stoppt `drain()` den aktuellen Durchlauf.
- Beim nächsten Öffnen werden alle Zeilen mit Status `sending` auf `pending` zurückgesetzt. Das schützt nach einem App-Absturz oder Prozessende vor dauerhaftem Blockieren.
- Ein erneuter Versand sendet byte-identischen Text; der Projektor blendet das Duplikat über `(Autor, ID)` aus. Ein abgebrochener Versand erzeugt daher kein sichtbares Duplikat.
- Eine Zeile kann nur verworfen werden, wenn sie nicht `sending` ist. Nach einem erfolgreichen Verwerfen wird die Warteschlange unmittelbar erneut geflusht. Bei entfernten oder gelöschten Chats zeigt die UI `Verwerfen` für alle nicht gerade gesendeten Outbox-Zeilen; sonst nur für `failed`-Zeilen.
- Antwortet `postmessage` mit 458, wird die Zeile als `failed` mit `chat_not_found` und `nextRetryAt = Number.MAX_SAFE_INTEGER` gespeichert. Der Chat wird als gelöscht markiert, die Zeile kann verworfen werden und wird nie erneut gesendet; spätere Zeilen desselben Chats bleiben bis dahin blockiert.

Quellen: [src/messaging/outboxService.ts](/src/messaging/outboxService.ts), [src/storage/db/sqliteOutboxRepository.ts](/src/storage/db/sqliteOutboxRepository.ts), [src/messaging/runtime/syncScheduler.ts](/src/messaging/runtime/syncScheduler.ts), [src/app/chat/[chatId].tsx](/src/app/chat/[chatId].tsx).

## `sentAt`, Server-Zone und Cache

`sentAt` ist die aus dem Serverfeld `time` berechnete Epoche in Millisekunden. Der Wert wird beim Einlesen einer Nachricht in [src/messaging/mappers.ts](/src/messaging/mappers.ts) gesetzt, in `raw_messages.sent_at` gespeichert und für Sortierung sowie Uhrzeitdarstellung verwendet.

Die Code-Zonenkarte in [src/session/serverTimeZone.ts](/src/session/serverTimeZone.ts) ordnet URLs zu:

| Server | Zone |
|---|---|
| HS-Default-URL `https://www2.hs-esslingen.de/~chkohl/chat` | `Europe/Berlin` |
| Backup-URL `https://api.chat.throin.de` | `UTC` |
| Andere/custom URLs | `UTC` |

Annahme **unverified**: Der HS-Server verwendet tatsächlich Europe/Berlin inklusive Sommer-/Winterzeit. Der Code bildet die Berliner Übergänge nach; wenn diese Annahme falsch ist, verschieben sich angezeigte Uhrzeiten um eine konstante Stundenabweichung, während Server-ID, Reihenfolge und Gruppierung unverändert bleiben. `sentAt` darf bei nicht parsebarem `time` `null` bleiben.

## Chatlisten-Sortierung und Vorschau

Die Chatliste liest die Zustandszeile in `chat_projection` (`lastText`, `lastAuthor`, `lastTime`, `displayName`); sie projiziert nie selbst. Chats werden nach `lastTime` absteigend sortiert, ohne Zustandszeile nach `firstSeenAt`, bei Gleichstand gewinnt die höhere Chat-ID. Reaktionen, Tags und Systemzeilen verschieben einen Chat deshalb weder nach oben noch in den Vorschautext.

- eigene Nachricht: `Du: <Text>`
- fremde Nachricht in einer Gruppe: `<Anzeigename oder userid>: <Text>`
- fremde Nachricht in einem Direktchat: nur der Text
- ohne anzeigbaren Text, ohne Zustandszeile oder mit veralteter Version: `Noch keine Nachrichten`

Der Name einer Gruppe kommt aus `display_name` (eine Umbenennung wird so ohne Projektion sichtbar); ein Direktchat zeigt immer den Namen der anderen Person. Pending-, sending- oder failed-Outbox-Zeilen erscheinen nicht in der Vorschau, nur im geöffneten Chat.

Quellen: [src/utils/chat-list-view.ts](/src/utils/chat-list-view.ts), [src/app/(tabs)/index.tsx](/src/app/(tabs)/index.tsx), [src/hooks/use-chat-previews.ts](/src/hooks/use-chat-previews.ts).

## Chats (nur strikte Chats, ADR-011)

- Ein Chat gehört zu dieser App genau dann, wenn sein gesamter Servername ein gültiger Header `cc1.<base64url {kind, moderation, name}>` ist (Art passend zum `directchat`-Flag, nie Chat 0). Der Sync verwirft alle anderen Chats, auch Chat 0, bevor er speichert: sie werden nie gespeichert, gepollt, gelistet oder durchsucht, unabhängig von der Mitgliedschaft.
- Der Chatbildschirm lädt Chat, Mitglieder und alle Zeilen und zeigt Zeitachse, Reaktionen und Tags aus `projectChat`. Zeilen, die kein Ereignis sind (Klartext fremder Clients), werden ausgeblendet und nur gezählt. Unlesbare `cc1.`-Zeilen und Zeilen neuerer Versionen erscheinen als graue Zeile.
- Tag-Filter: Die Filterleiste zeigt `projectionTagList(projection)`; ein gewählter Tag filtert über `filterTimelineByTag` (Vergleich über `tagKey`). Wartende Tag-Änderungen wirken sofort.
- Senden, Antworten, Reaktionen, Tags, Fragen und Stimmen laufen als Ereignisse durch die Outbox, auch offline. Die Anzeige erfolgt sofort über ein Overlay (virtuelle Zeilen des Absenders); sobald die echte Zeile eintrifft, blendet der Projektor das Duplikat über `(Autor, ID)` aus.
- Fehlgeschlagene Änderungen, die keine Nachricht sind, erscheinen als Banner über dem Composer mit „Verwerfen“; fehlgeschlagene Nachrichten zeigen ihren Fehler in der Blase.
- Anlegen: Der Name wird mit `strictChatName` gebaut (Steuerzeichen entfernt, Leerraum zusammengefasst, auf 100 Einheiten gekürzt, ohne Surrogatpaar zu trennen, mindestens 2 Zeichen). `<` und `>` sind erlaubt, weil Base64url unverändert durch den Server geht. Nach dem Anlegen liest die App den gespeicherten Namen erneut; weicht er ab oder ist der Chat nicht gespeichert, löscht sie den Chat wieder (best effort) und meldet „Der Server hat den Chatnamen verändert. Der Chat wurde nicht angelegt.“ War die Aktualisierung offline, entfällt die Prüfung. Danach wird genau ein `joined` eingereiht (Fehler werden geschluckt, die Selbstheilung repariert es). Ein Direktchat läuft: Anlegen, Prüfen, `joined`, Einladen. Lernräume haben die Art `study-room`.
- Beitreten: Nach erfolgreichem Beitritt wird `joined` eingereiht.
- Verlassen: Die App sendet zuerst `left` und wartet auf den Erfolg, erst danach ruft sie `leavechat` auf. Schlägt `left` fehl, bleibt die Mitgliedschaft. Solange die Outbox Zeilen für den Chat hat, wird das Verlassen abgelehnt („Es warten noch Nachrichten oder Änderungen. Bitte erst senden oder verwerfen.“). Besitzer können nicht verlassen (Server-Code 461).
- Selbstheilung: Nach jedem erfolgreichen Sync-Takt prüft die App für jeden beigetretenen, bekannten, nicht verschwundenen Chat, der in diesem Takt gepollt wurde, ob das letzte eigene Systemereignis fehlt oder `left` ist und keine Outbox-Zeile ein `joined` ist; dann reiht sie ein `joined` ein, höchstens einmal pro Chat und Account-Sitzung.
- Projektion in die Tabellen: Die App schreibt aktive Tags und Reaktionen in `message_tags` und `message_reactions` und hält in `chat_projection` eine Zustandszeile pro Chat. Strategie ist der vollständige Neuaufbau; die Zustandszeile wird zuletzt geschrieben, damit ein Absturz dazwischen als „veraltet“ gilt. Ausgelöst durch einen Poll mit neuen Zeilen, eine geänderte Mitgliederliste und das Öffnen des Accounts. Nach jedem Neuaufbau meldet der Dienst `StorageEvents.emitChatData(chatId)`.
- Chatübergreifende Suche: Tag-Treffer aus `message_tags`, Text-Treffer aus der Projektion (nur sie kennt bearbeitete Texte, Löschungen und Außenstehende). `projectionMemo.ts` hält etwa 8 Projektionen im LRU-Speicher (Chat-ID, Chatname, höchste Zeilen-ID, Mitglieder-Schlüssel, eigene Userid), damit ein Tastendruck nicht jeden Chat neu projiziert.

## Einmaliger Reset bei fehlendem `sentAt`

Beim Öffnen des Account-Storage wird ein Repair-Scan ausgeführt. Wenn für einen beigetretenen Chat die höchste gespeicherte Nachricht `sentAt === null`, aber `serverTime` parsebar ist, wird nur dieser Chat zurückgesetzt: Alle gespeicherten `raw_messages` des Chats und `polledUpTo` werden gelöscht. Das Chat-Zeilenobjekt, Mitglieder, Profile, Outbox-Zeilen und andere Chats bleiben erhalten. Danach werden die Nachrichten normal neu abgerufen. Der Repair läuft einmal pro Account-Öffnung; ein unparsebarer Wert löst keinen Reset aus.

Quellen: [src/messaging/runtime/syncScheduler.ts](/src/messaging/runtime/syncScheduler.ts), [src/storage/db/sqliteMessageRepository.ts](/src/storage/db/sqliteMessageRepository.ts).

## Sync-Takt und Offline-Lesen

- Alle Sync-, Chat-Aktions- und Outbox-Anfragen teilen einen FIFO-Request-Gate mit höchstens 3 Starts pro Sekunde; Login, Logout und `ping` bleiben ungated.
- Bei einem HTTP-403 mit der generischen Meldung `Invalid server response` wird der Sync-Status `access_denied`; der Gate blockiert weitere Anfragen zunächst 60 s und probiert danach genau eine Anfrage. Wiederholte Ablehnungen verlängern die Wartezeit auf 120 s, 240 s und höchstens 300 s; nach einem erfolgreichen Probeversuch wird der Backoff zurückgesetzt.
- Während des Backoffs wird kein weiterer Netzwerkaufruf gestartet. Sync-Ticks laufen im normalen Takt weiter, schlagen aber am Gate sofort fehl; die Outbox wird während der Blockade nicht geleert und eine beim Senden abgelehnte Zeile wird mit linearer Wiederholungszeit als `access_denied` markiert.
- Die Chatliste zeigt bei `access_denied` einen Hinweis zu Token oder Anfragelimit. Da derselbe HTML-403 für beide Ursachen verwendet wird, kann die App sie nicht unterscheiden.
- Während die App im Vordergrund ist, läuft alle 5 s ein Sync-Takt.
- In jedem Takt wird zuerst die Chatliste angefordert.
- Profile werden höchstens alle 10 Minuten angefragt.
- Der geöffnete Chat wird in jedem Takt angefordert.
- Andere beigetretene Chats werden höchstens alle 30 s angefordert.
- Joined forum feeds follow the same schedule; an open feed or post is polled every 5 s. Forum-post chats are excluded from generic 30 s polling. While a joined feed is open, its public post chats are refreshed round-robin for scores, at most once per 10 minutes per post and with at least 30 seconds between post polls. Closing the feed drops the queue; an open post uses the normal open-chat interval instead. Unjoined forums have no score queue. All requests use the shared gate and backoff. Device-only account and chat settings retain attempt timestamps across restarts when storage is persistent; the web memory fallback loses them on reload.
- Forum posts are projected only when their referenced post chat and server owner match. A known public post chat missing from a successful chat snapshot is hidden until it returns.
- Nach einem erfolgreichen Chat-Snapshot reconciliert der Sync beide System-Purposes (`admin`, `profiles`) mindestens einmal pro normaler Chatlisten-Aktualisierung: für jeden Purpose wird der gültige Header-Chat mit der niedrigsten ID ausgewählt, der ausgewählte Chat wird bei Bedarf beigetreten und ein `joined`-Ereignis wird eingereiht.
- Fehlende System-Chats werden erst erstellt, nachdem ein vollständiger Chat-Snapshot des Servers vorliegt. Die erzeugten Namen tragen den System-Header `purpose`; die Auswahl erfolgt ausschließlich über diesen Header, nie über den Namen. Wenn beim Anlegen eine niedrigere ID desselben Purpose auftaucht, wird der neu angelegte Chat wieder gelöscht.
- Ausgewählte System-Chats folgen wie andere beigetretene Chats der normalen Poll-Cadence: der geöffnete Chat wird bei jedem Takt angefragt, andere höchstens alle 30 s. Offline ändert der letztere keine Serverdaten und zeigt weiter lokale Projektionen.
- Chats, die aus `getchats` verschwinden und mindestens eine gespeicherte Nachricht haben, werden höchstens alle 10 Minuten mit `getmessages(fromid = polledUpTo - 1)` geprüft. Eine leere Antwort markiert den Chat als gelöscht; Nachrichten in der Antwort bedeuten, dass der Chat noch lesbar ist und der Nutzer ihn vermutlich verlassen hat.
- Chats ohne gespeicherte Nachrichten werden nicht geprüft. Bereits als gelöscht markierte Chats werden nicht erneut geprüft. Ein Chat, der in einem späteren `getchats`-Snapshot wieder auftaucht, wird wieder aktiv.
- Chats werden nie automatisch gelöscht oder gepurgt. Der lokale Verlauf bleibt bei entfernten und gelöschten Chats lesbar; ein Administrator, der die Cursor-Nachricht entfernt hat, kann ohne neuere Nachricht fälschlich als Löschung erkannt werden, was wegen des erhaltenen Verlaufs unkritisch ist.
- Beim ausdrücklich bestätigten Löschen entfernt der Owner den Chat auf dem Server; ein Mitglied verlässt ihn. Anschließend werden die lokalen Chatdaten einschließlich des Verlaufs entfernt. Lokale Daten anderer Geräte bleiben erhalten.
- Identische Chat-Snapshots werden nicht erneut angewendet; der Code führt dafür einen in-Memory-Vergleich des vorherigen JSON-Snapshots. `Identisch` bedeutet dieselbe JSON-Darstellung des gefetchten Snapshots.
- Ein Netzwerkfehler beendet den laufenden Zyklus; lokale Daten bleiben erhalten und werden weiterhin angezeigt.

Quellen: [src/messaging/runtime/syncScheduler.ts](/src/messaging/runtime/syncScheduler.ts), [src/messaging/syncService.ts](/src/messaging/syncService.ts), [src/messaging/ports.ts](/src/messaging/ports.ts).

## Speicher und Sitzung

- Native: Eine SQLite-Datenbank `chat_<accountId>.db` pro Account.
- Web: SQLite nur bei Cross-Origin-Isolation, Secure Context, SharedArrayBuffer und OPFS. Ohne eine Bedingung wird auf In-Memory-Storage gewechselt:
  - `no_isolation`
  - `no_secure_context`
  - `no_opfs`
  - `open_failed`
- Im Memory-Fallback arbeitet die App normal während der laufenden Seite, verliert Account-Daten aber beim Neuladen oder Schließen der Seite. Ein Benutzer sieht keine separate explizite Speicherstatusansicht; die Anwendung nutzt den Fallback stillschweigend.
- Fehlgeschlagene lokale Account-Löschungen werden in der KV-Liste `storage.pendingDeletions` vorgemerkt und beim nächsten erfolgreichen SQLite-Öffnen erneut versucht.
- Der Lernstatus ist gerätelokal und liegt in der Account-Datenbank; Tags und Reaktionen sind Kopien der Projektion und werden aus `raw_messages` neu aufgebaut.
- The device-only image cache stores base64 in `attachments` using the photo ID. Its LRU budget is 30 MiB of decoded image bytes (base64 consumes additional space); access timestamps are updated at most once per minute. The cache and Main Chat media events are account-scoped and removed with the account. Web memory fallback remains volatile.
- Main Chat gallery/profile-image events are retained for offline reconstruction; this event metadata is not included in the image-byte budget and can grow over time.
- `Logout` löscht Token und aktive Auswahl, behält aber Registry-Account und Account-Datenbank.
- `Deregister`/Account löschen löscht zuerst nach Servererfolg Secrets, Registry-Eintrag und lokale Account-Daten; bei Netzwerk- oder Serverfehler bleibt lokal alles unverändert.

Quellen: [src/storage/accountStorageManager.ts](/src/storage/accountStorageManager.ts), [src/storage/db/openDatabase.ts](/src/storage/db/openDatabase.ts), [src/session/sessionService.ts](/src/session/sessionService.ts), [docs/adr/adr-003_web-secret-storage.md](/docs/adr/adr-003_web-secret-storage.md).

## Bekannte Grenzen

- Die lokale Datenbank ist nicht verschlüsselt.
- Auf dem Web liegen Tokens und Admin-Schlüssel im `localStorage`; jedes Skript auf derselben Origin kann sie lesen (ADR-003).
- Die Web-App-Shell wird erst nach einem erfolgreichen Online-Aufruf zwischengespeichert und benötigt HTTPS (oder localhost). Der Service Worker speichert keine Accountdaten. Im Web-Memory-Fallback gehen Sitzungen und Chatdaten beim Neuladen weiterhin verloren.
- Mehrere Browser-Tabs haben keine durchgehende Lock-/Race-Vermeidung für Session- und Storage-Zugriffe.
- Kein Push.
- Keine Ende-zu-Ende-Verschlüsselung.
- Ein strikter Chat ohne Zustandszeile in `chat_projection` (frisch angelegt, noch kein Poll) zeigt in der Chatliste `firstSeenAt` und „Noch keine Nachrichten“ und liefert keine Tag-Treffer in der chatübergreifenden Suche, bis der Neuaufbau gelaufen ist. Das Fenster schließt sich mit dem nächsten Poll oder dem nächsten Öffnen des Accounts.
- Ein Chat, dessen Header der Server verändert hat oder den ein anderes Team angelegt hat, ist für diese App unsichtbar und bleibt es (es gibt keine Umwandlung).

## Manuelle Prüfmatrix

| ID | Szenario | Schritte | Erwartet | Web | Android | iOS |
|---|---|---|---|---|---|---|
| O-01 | Gespeicherte Chats und Nachrichten im Flugmodus lesen | App öffnen, Flugmodus einschalten, Chatliste und gespeicherten Chat öffnen | Bereits geladene Chats und Nachrichten bleiben lesbar; keine Serverantwort wird benötigt |  |  | not tested (no hardware) |
| O-02 | Offline senden, danach wieder verbinden | Flugmodus einschalten, Nachricht senden, zeigen `pending`/`sending`/`failed`, Flugmodus ausschalten | Nachricht bleibt in der Outbox; nach Wiederverbindung wird sie gesendet und serverseitig bestätigt |  |  | not tested (no hardware) |
| O-03 | Reihenfolge zweier Offline-Nachrichten | Zwei Nachrichten schnell hintereinander offline senden | Beide bleiben pro Chat nach `createdAt` geordnet; zweite wird erst nach erfolgreicher erster bzw. nach deren Fälligkeit verarbeitet |  |  | not tested (no hardware) |
| O-04 | Fehlgeschlagene Nachricht verwerfen | Offline eine Nachricht bis `failed` bringen, `Verwerfen` wählen | Zeile wird lokal entfernt und die Warteschlange wird unmittelbar geflusht |  |  | not tested (no hardware) |
| O-05 | App mit `sending`-Zeile beenden | Nachricht starten und Prozess/App während Status `sending` beenden | Beim nächsten Öffnen wird `sending` zu `pending` zurückgesetzt und erneut gesendet; eine serverseitige Duplikatannahme ist möglich |  |  | not tested (no hardware) |
| O-06 | Hintergrund/Vordergrund | Sync läuft im Vordergrund, App in Hintergrund setzen, zurückkehren | Hintergrund stoppt neue 5-s-Takte; Rückkehr zum Vordergrund startet einen neuen Zyklus |  |  | not tested (no hardware) |
| O-07 | Account wechseln mit pending Nachricht | Nachricht in Account A einreihen, zu Account B wechseln | Account A bleibt auf seiner Warteschlange; laufende oder spätere Schreibzugriffe werden nicht dem aktiven Account zugeschrieben |  |  | not tested (no hardware) |
| O-08 | Web ohne COOP/COEP-Header | Static App ohne Cross-Origin-Isolation laden | Storage-Fallback `no_isolation`; Funktion läuft in Memory, Daten über Reload nicht persistiert |  |  | not tested (no hardware) |
| O-09 | Reload bei Web-Memory-Fallback | Nachricht/Chatdaten in Memory-Fallback laden, Seite neu laden | Daten des laufenden Memory-Stores sind verschwunden; erneuter Login/Server-Sync erforderlich |  |  | not tested (no hardware) |
| O-10 | Logout und erneuter Login behalten Daten | Offline oder online Logout durchführen, erneut anmelden | Account/Chats/Nachrichten bleiben lokal erhalten; nur Secrets und aktive Auswahl werden beim Logout entfernt |  |  | not tested (no hardware) |
| O-11 | Deregister löscht Daten | Account löschen mit erfolgreicher Serverantwort | Secrets, Registry-Account und Account-Datenbank werden entfernt; bereits gesendete Servernachrichten bleiben auf dem Server bestehen |  |  | not tested (no hardware) |
| O-12 | Server beim Start unerreichbar | Gespeicherte Sitzung wählen und Server offline lassen, App starten | Bestehende lokale Sitzung wird ohne Netzwerkprüfung wiederhergestellt; lokale Chats und Nachrichten bleiben lesbar |  |  | not tested (no hardware) |
| O-13 | 456 erzwingt Logout | Ungültigen/abgelaufenen Token erzeugen und Sync oder Outbox auslösen | 456 wechselt die aktive Sitzung zum Logout, löscht Token und aktive Auswahl; lokale Accountdaten bleiben erhalten |  |  | not tested (no hardware) |
| O-14 | Chat offline erstellen | Im New-Chat-Dialog offline Gruppe/Direktchat erstellen | Netzwerkfehler wird angezeigt; kein Chat wird optimistisch hinzugefügt |  |  | not tested (no hardware) |
| O-15 | Offline einladen | Bei erreichbar gespeichertem Chat offline eine Person einladen | Netzwerkfehler wird angezeigt; der Chat und die Einladungsansicht ändern sich nicht |  |  | not tested (no hardware) |
| O-16 | Öffentlichen Chat offline beitreten | Öffentliche Liste öffnen und offline `Beitreten` wählen | Netzwerkfehler wird angezeigt; Chat bleibt unbeitgetreten bzw. lokale Mitgliedschaft ändert sich nicht |  |  | not tested (no hardware) |
| O-17 | Einladung offline ablehnen | Offline auf `Ablehnen` bestätigen | Netzwerkfehler wird angezeigt; Einladung bleibt lokal in der Liste |  |  | not tested (no hardware) |
| O-18 | Feststeckende Warteschlange prüfen | Eine frühere Zeile dauerhaft `failed` halten, danach eine spätere Zeile desselben Chats einreihen | Die spätere Zeile bleibt durch Head-of-Line-Blocking stehen, bis die frühere verworfen oder erfolgreich gesendet wurde |  |  | not tested (no hardware) |
| O-19 | Strikten Chat offline beschreiben | Seed-Chat „Seed Strict“ öffnen, offline eine Nachricht senden und eine Reaktion setzen | Nachricht und Reaktion erscheinen sofort als Overlay mit Status-Icon; nach Wiederverbindung werden sie gesendet und die echte Zeile ersetzt das Overlay ohne Duplikat |  |  |  |
| O-20 | Antwort im strikten Chat | Auf eine Nachricht wischen bzw. „Antworten“ wählen und senden | Die Antwort zeigt über dem Text den einzeiligen Ausschnitt der zitierten Nachricht; auf dem zweiten Gerät erscheint derselbe Ausschnitt |  |  |  |
| O-21 | Tags im strikten Chat angleichen | Als A zwei Tags setzen, als B eine Schreibweise ändern und den anderen entfernen | Beide Geräte zeigen denselben Endsatz; bei geänderter Schreibweise gilt die zuletzt gesendete |  |  |  |
| O-22 | Fehlgeschlagene Nicht-Nachricht verwerfen | Netzwerk am Router blockieren, sodass eine Reaktion `failed` wird, dann „Verwerfen“ im Banner wählen | Banner nennt den Fehler; nach dem Verwerfen verschwindet die optimistische Reaktion und die Warteschlange enthält kein fehlgeschlagenes Ereignis mehr |  |  |  |
| O-23 | Eigene Nachricht im strikten Chat bearbeiten | Eigene gesendete Nachricht über das Menü „Nachricht bearbeiten“ wählen, Text ändern, speichern | Der Composer ist vorbefüllt und zeigt den Banner; nach dem Speichern steht der neue Text mit „bearbeitet“ da, das zweite Gerät zeigt ihn nach dem Sync ebenfalls |  |  |  |
| O-24 | Unveränderter oder leerer Text | Bearbeiten öffnen und den Text unverändert lassen bzw. leeren | Der Speichern-Knopf bleibt deaktiviert; Enter auf Web speichert nicht |  |  |  |
| O-25 | Gesendete Nachricht offline bearbeiten | Offline eine gesendete Nachricht bearbeiten | Der neue Text erscheint sofort optimistisch; nach Wiederverbindung wird das Ereignis gesendet, ein Fehlschlag zeigt den Banner mit „Erneut versuchen“ |  |  |  |
| O-26 | Nachricht im strikten Chat löschen | Eigene Nachricht über das Menü „Nachricht löschen“ löschen und bestätigen | Die Nachricht zeigt „Nachricht gelöscht“; das zweite Gerät stimmt nach dem Sync zu; Bearbeiten und Löschen werden nicht mehr angeboten |  |  |  |
| O-27 | Moderation | Als Owner in einem moderierten Chat die Nachricht eines Mitglieds löschen; dasselbe als Owner ohne Moderation und als Mitglied versuchen | Nur der Owner im moderierten Chat sieht „Nachricht löschen“ und bekommt den Moderationstext in der Bestätigung |  |  |  |
| O-28 | Ungeendete Nachricht bearbeiten | Im Flugmodus eine Nachricht senden, dann „Bearbeiten“ an der Zeile wählen und speichern | Die Zeile wird an Ort und Stelle geändert; nach Wiederverbindung entsteht genau eine Nachricht mit dem endgültigen Text, ein `replyTo` bleibt erhalten |  |  |  |
| O-29 | Fehlgeschlagene Nachricht bearbeiten | Eine Nachricht bis `failed` mit `attempts > 0` bringen, dann bearbeiten | Nach dem Senden erscheint genau eine Nachricht mit dem endgültigen Text, kein Duplikat |  |  |  |
| O-30 | Ungeendete Nachricht löschen | Im Flugmodus eine Nachricht senden und die Zeile löschen | Die Zeile verschwindet und es wird nichts gesendet; eine Zeile im Zustand `sending` bietet keine Aktionen |  |  |  |
| O-32 | Bearbeiten abbrechen | Bearbeiten öffnen, dann antworten oder Tags bearbeiten | Der Bearbeiten-Modus endet und der vorherige Entwurf steht wieder im Composer |  |  |  |
| O-33 | Vorschau und Suche nach dem Bearbeiten | Eine Nachricht bearbeiten und danach die Chatliste und die Suche prüfen | Vorschau und Suchtreffer zeigen den neuen Text; die Suche findet den Platzhalter „Nachricht gelöscht“ nicht |  |  |  |
| O-41 | Chatliste ohne Projektion | Drei strikte und drei fremde Chats anmelden, Chatliste öffnen und in einem strikten Chat eine Reaktion setzen | Vorschau, Zeit und Reihenfolge stimmen; die Reaktion verschiebt den Chat nicht und ändert den Vorschautext nicht |  |  |  |
| O-42 | Chatübergreifende Suche nach einem Tag | Im Suchfeld `Prüfung` tippen, während mehrere strikte Chats gespeichert sind | Treffer aus strikten Chats erscheinen; schnelles Tippen friert die Web-App nicht ein (Projektion kommt aus dem LRU-Speicher) |  |  |  |
| O-43 | Tag-Filter im strikten Chat | In einem strikten Chat einen Tag-Chip wählen und wieder `Alle Nachrichten` | Nur Nachrichten mit diesem Tag bleiben sichtbar; eine wartende Tag-Änderung wirkt sofort; ohne Treffer erscheint „Keine Nachrichten mit diesem Tag“ |  |  |  |
| O-44 | Umbenennung im strikten Chat | In einem strikten Chat umbenennen und zur Chatliste zurückkehren | Die Liste zeigt den neuen Namen aus `display_name`, ohne dass die Chatliste projiziert |  |  |  |
| O-45 | Fremder Chat bleibt unsichtbar | Mit einem Chat ohne Header (andere Gruppe, Chat 0) anmelden und einen Sync-Takt abwarten | Der Chat erscheint weder in der Liste noch in Suche, Öffentlich oder Einladungen; es gibt keine Anfragen für ihn |  |  |  |
| O-49 | Composer-Entwurf wiederherstellen | In einem Chat Text eingeben, den Chat verlassen und wieder öffnen; danach senden | Der ungesendete Text erscheint wieder im richtigen Chat, und nach erfolgreichem Senden ist das Feld leer |  |  |  |
| O-46 | Klartext im strikten Chat | Mit curl eine Klartext-Zeile in einen strikten Chat posten | Die Zeile erscheint nicht in der App; nichts ist beschädigt |  |  |  |
| O-47 | Lernraum | Einen Lernraum anlegen | Er erscheint in der Lernraum-Liste (Art `study-room`) und nicht ohne Weiteres wie ein normaler Chat benannt |  |  |  |
| O-48 | Web-App nach erstem Aufruf offline öffnen | `npm run export:web` ausführen, Export über HTTPS oder localhost bereitstellen, App einmal online öffnen und anschließend Verbindung trennen und neu laden | App-Shell und Navigation laden aus dem Service-Worker-Cache; Accountdaten bleiben nur verfügbar, wenn der Browser-Storage sie persistent gespeichert hat |  |  |  |
| O-50 | Fresh Server mit System-Chats | Einen neuen Server mit mindestens einem Admin-Account ohne vorhandene System-Chats anmelden | Nach dem ersten vollständigen Chat-Snapshot werden `admin` und `profiles` mit gültigen System-Headern angelegt und beigetreten; niedrigere bestehende IDs desselben `purpose` gewinnen danach |  |  | not tested (no hardware) |
| O-51 | Zweiter Client tritt System-Chats bei | Einen zweiten Account auf demselben Server anmelden, nachdem `admin` und `profiles` existieren | Der zweite Client erkennt beide Chats über den Header-`purpose`, wählt pro Purpose die niedrigste ID und tritt ihnen automatisch bei; sie bleiben unsichtbar |  |  | not tested (no hardware) |
| O-52 | Promote/Demote und Owner-Schutz | Als Admin einen anderen Account promoten, als dieser Admin einen weiteren Account promoten/demoten; danach Owner-Demote versuchen | Alle Admins sind gleich berechtigt; Promotion und Demotion nicht-owner-Admins funktionieren; Owner kann nicht degradiert werden |  |  | not tested (no hardware) |
| O-53 | Nicht-Admin-Setting wird ignoriert | Mit einem nicht-admin Account `registry.set` für einen registrierten Schlüssel senden | Das Event wird in der Projektion nicht angewendet; lokal erscheint kein neuer Wert und kein nicht-admin Account ändert die Einstellung |  |  | not tested (no hardware) |
| O-54 | Unregistrierter Setting-Key | Als Admin `registry.set` mit unbekanntem oder unregistriertem Key senden | Das Setting wird nicht in `system_settings` geschrieben oder über `getSetting`/`getSettings` zurückgegeben |  |  | not tested (no hardware) |
| O-55 | Avatar größer als 5 MB abweisen | Eine typische Bilddatei über 5 MB als eigenen Avatar auswählen | Der lokale Schreibvorgang wird abgewiesen und erzeugt keine Outbox-Zeile |  |  | not tested (no hardware) |
| O-56 | Avatarformate JPEG/WebP/PNG | JPEG, WebP und PNG als Avatar testen | Jede vom Picker unterstützte typische Bilddatei wird quadratisch zugeschnitten, auf 512 × 512 Pixel verkleinert und als PNG in die Outbox gestellt |  |  | not tested (no hardware) |
| O-57 | Avatar offline | Offline einen gültigen typischen Avatar auswählen | Das quadratisch zugeschnittene PNG samt `avatar`-Ereignis bleibt in der Outbox; nach Wiederverbindung wird es gesendet und die lokale Projektion aktualisiert |  |  | not tested (no hardware) |
| O-58 | System-Chats überall versteckt | Nach der Auto-Join-Sync Chatliste, Einladungen, Öffentlich/Browsing, Chatname-Suche und Nachrichtensuche prüfen | Weder `admin` noch `profiles` erscheinen in irgendeiner Liste oder Suche; ihre `purpose`-Header werden nicht als Chatname angezeigt |  |  | not tested (no hardware) |
| O-59 | QR-Einladung offline | Owner-Chat öffnen, Flugmodus einschalten und „Per QR-Code einladen“ prüfen | Der Owner-Bildschirm zeigt, dass der Code offline nicht verfügbar ist; es wird kein Lobby-Chat angelegt |  |  | not tested (no hardware) |
| O-60 | QR-Code Ablauf | Owner-Code 5 Minuten anzeigen bzw. Code beenden; danach 30 Sekunden beobachten | Nach Ablauf bleibt die Grace-Phase 30 Sekunden pollingfähig, danach wird der Lobby-Chat gelöscht |  |  | not tested (no hardware) |
| O-61 | QR-Code Hintergrund | Owner-App während aktiven Codes in den Hintergrund legen und länger als 30 Sekunden dort lassen | Beim Rückkehren wird der Lobby-Chat bereinigt; der Code wird nicht weiter aktiv gepollt |  |  | not tested (no hardware) |
| O-62 | QR-Code Scanner | Kamera erlauben/ablehnen und QR-Code beziehungsweise eingefügten Text prüfen | Gültiger eigener Server-Code öffnet die bestätigte Beitrittsabfrage; falscher Server oder Format zeigt eine klare deutsche Fehlermeldung |  |  | not tested (no hardware) |
| O-63 | QR-Einladung ohne Antwort | Gültigen Code senden, aber der Owner antwortet nicht innerhalb von 45 Sekunden | Nach Timeout erscheint die deutsche Antwort „Keine Antwort. Der Code ist abgelaufen oder die App des Owners ist nicht geöffnet.“ |  |  | not tested (no hardware) |
| O-64 | Create forum | Create a public forum with moderation off, then another with it on | Both appear in My Forums; the moderation explanation states it is not enforced | | | not tested |
| O-65 | Join forum | With another account browse and join a forum; retry while offline | Online it appears in My Forums; offline joining displays the network error | | | not tested |
| O-66 | Forum visibility | Check chat list, pickers, public browse, invites and search | Forums and forum-post chats do not appear in ordinary lists or search | | | not tested |
| O-67 | Duplicate forum names | Create two forums with the same name | Both remain independently visible and joinable | | | not tested |
| O-68 | Create post | Join a forum, create a post, open it as another account and send a comment | The feed shows title, preview, author, time and the score (or “–” before the first poll); the post body is pinned, joining is shown and the comment appears as a reply | | | not tested |
| O-69 | Interrupted creation | Kill the app after the post chat is created but before the feed event is queued | No incomplete post appears in the feed; an orphan chat may remain hidden | | | not tested |
| O-70 | Forged post | Use curl with one account to send `forum.post` referencing another account's post chat | The event is rejected and no post appears | | | not tested |
| O-71 | Hide post | As author, or as the owner of a moderated forum, confirm hiding a post | The row disappears in this app; original server data remains readable | | | not tested |
| O-72 | Two forums | Create posts in two different joined forums | Each feed contains only its own posts; opening and returning to each feed resumes its polling | | | not tested |
| O-73 | Forum votes | With two accounts, vote up and down on the other account's post and comment; switch direction, then press the active direction again | Scores and highlights converge after sync; switching replaces the vote, pressing again removes it; own messages cannot be voted on | | | not tested |
| O-74 | Offline forum vote | In a joined post go offline, vote, then reconnect; separately discard a failed vote with “Verwerfen” | The score changes immediately, sends after reconnect and does not duplicate; discarding removes the failed optimistic change | | | not tested |
| O-75 | Forum score polling | Observe requests in the sync status or network log while opening a joined feed with several posts, then open a post and close the feed | Feed polls every 5 s; score polls have a 30 s gap and a 10 min per-post minimum; the open post uses 5 s polling, and no score queue remains after closing the feed | | | not tested |
| O-76 | Forged votes | Using curl and a test account, post encoded `vote` events as the target author and as a non-participant without a valid membership interval | Both votes are rejected by the client projection and do not change the score; the server itself does not enforce these rules | | | not tested |
| O-77 | Feed ordering | With known positive, zero and negative scores plus an unpolled post, select “Beste”, then “Neueste” | Best orders known scores descending and unknown last; Newest orders by feed event ID descending | | | not tested |
| O-78 | Cached photos after offline restart | View message, gallery, group and profile photos online; stop the app, disconnect and reopen it | Previously cached images and the gallery selection are visible while retained in persistent account storage | | | not tested |
| O-79 | Save photo offline | View a photo online, disconnect, save it; also try a photo never loaded before | Cached photo is saved; a cache miss shows “Bild ist offline nicht verfügbar.” | | | not tested |
| O-80 | Image cache budget | Load enough distinct photos to exceed 30 MiB of decoded image data; inspect the account database | Stored decoded image bytes stay within 30 MiB after each write; older, less recently accessed photos are evicted | | | not tested |
