# Offline-Verhalten

## Funktionsmatrix

| Funktion | Funktioniert offline? | Mechanismus |
|---|---|---|
| Gespeicherte Chats lesen | Ja | Lokale Chatliste aus der per-Account-SQLite-Datenbank bzw. im Web-Fallback aus dem Speicher |
| Gespeicherte Nachrichten lesen | Ja | Lokale Nachrichtenliste pro Chat aus `raw_messages`; der Chatbildschirm fordert keine Serverantwort für einen bereits gespeicherten Verlauf |
| Gespeicherte Profile lesen | Ja | Lokale Profiltabelle und Chat-Mitglieder werden aus dem Account-Storage gelesen |
| Nachricht schreiben | Ja, Speicherung garantiert; Versand wird nachgereicht | Nachricht wird in den Outbox-Speicher geschrieben und später gemeinsam mit Sync-Zyklen oder unmittelbar nach dem Einreihen gesendet |
| Chat erstellen | Nein für die Serveraktion | `createGroup`/`createDirectChat` ruft den Server synchron auf; offline gibt es einen Netzwerkfehler und keine lokale Optimierung |
| Einladen | Nein für die Serveraktion | `invite` ruft den Server synchron auf; offline gibt es einen Netzwerkfehler |
| Einladung annehmen/öffentlichen Chat beitreten | Nein für die Serveraktion | `joinChat` ruft den Server synchron auf; die lokale Chatliste wird nur nach einer erfolgreichen oder serverseitig abgelehnten Serveraktion aktualisiert |
| Einladung ablehnen | Nein für die Serveraktion | `rejectInvite` ruft den Server synchron auf; die lokale Liste bleibt offline unverändert |
| Anmeldung | Teilweise: gespeicherte Sitzung wird offline wiederhergestellt | Beim Start werden Account, Server und Token aus dem lokalen Registry-/Secret-Storage wiederhergestellt, ohne Netzwerkprüfung. Eine neue Login-/Registrierungsanfrage benötigt den Server |
| Abmelden | Ja lokal | Logout löscht den lokalen Token und die aktive Account-Auswahl; die Serverabmeldung läuft offline nur als 5-Sekunden-Best-Effort |
| Server hinzufügen | Auswahl/Registrierung nur nach Erreichbarkeitstest | Eine eingegebene URL wird geparst und per `ping` geprüft; nur ein erreichbarer Server kann hinzugefügt und ausgewählt werden |
| Chatübergreifende Suche | Ja | Fremde Chats werden in `raw_messages` gesucht, strikte Chats aus der gespeicherten Projektion und `message_tags`; kein Netzwerk nötig |
| Tag-Filter im strikten Chat | Ja | Filtert die laufende Projektion des geöffneten Chats; wartende Tag-Änderungen aus der Outbox wirken sofort |

Quellen: [src/messaging/outboxService.ts](/src/messaging/outboxService.ts), [src/messaging/chatActions.ts](/src/messaging/chatActions.ts), [src/session/sessionService.ts](/src/session/sessionService.ts), [src/hooks/use-messages.ts](/src/hooks/use-messages.ts).

## Outbox-Lebenszyklus

Eine Zeile hat einen der Zustände `pending`, `sending` oder `failed`.

- Beim Einreihen wird Text-Nachrichten eine lokale ID zugeordnet und die Zeile mit `createdAt` als `pending` gespeichert.
- `drain()` liest fällige Zeilen alters- und reihenfolgenorientiert, zuerst nach `createdAt` und dann nach Datenbank-Reihenfolge.
- Vor dem eigentlichen Versand geht eine Zeile von `pending` oder `failed` auf `sending`.
- Bei Erfolg wird die Zeile gelöscht. Danach wird für denselben Chat eine sofortige Einzelabfrage gestartet, damit die bestätigte Servernachricht den Optimismus-Eintrag möglichst bald ersetzen kann.
- Bei einem Fehler wird `attempts` erhöht und die Zeile auf `failed` gesetzt. Der nächste Versuch liegt linear bei `attempts * 2 s`, begrenzt auf höchstens 30 s.
- Es gibt kein Attempt-Limit: eine Nachricht bleibt bis zum Erfolg oder bis zum manuell bestätigten Verwerfen in der Warteschlange.
- Das Aufteilen nach Chats funktioniert als Sperre: Jede Chat-ID blockiert spätere Zeilen desselben Chats, solange eine Zeile `sending` ist oder ein aktueller `failed`-Termin noch in der Zukunft liegt. Andere Chats werden weiterhin verarbeitet.
- Bei einem Netzwerkfehler stoppt `drain()` den aktuellen Durchlauf.
- Beim nächsten Öffnen werden alle Zeilen mit Status `sending` auf `pending` zurückgesetzt. Das schützt nach einem App-Absturz oder Prozessende vor dauerhaftem Blockieren.
- Der Server liefert keine lokale Idempotenzkorrelation zurück. Wird ein ungewisser oder abgebrochener Versand später erneut gesendet, kann dieselbe Nachricht serverseitig doppelt angenommen werden; ein Duplikat kann nicht automatisch erkannt werden.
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

Chats werden nach Aktivität absteigend sortiert:

1. Die letzte gespeicherte Nachrichten-ID liefert deren `sentAt` oder, falls `sentAt` fehlt, `receivedAt`.
2. Hat ein Chat keine gespeicherte Nachricht, zählt `firstSeenAt`.
3. Bei gleichem Zeitwert gewinnt die höhere Chat-ID.

Die Vorschau liest die höchste Server-Nachrichten-ID je Chat und zeigt:

- eigene Nachricht: `Du: <Text>`
- fremde Nachricht in einem Nicht-Direktchat: `<Anzeigename oder userid>: <Text>`
- fremde Nachricht in einem Direktchat: nur der Nachrichtentext
- Foto-/Datei-Kennungen werden als `Foto`/`Datei` gezeigt
- ohne anzeigbaren Text: `Noch keine Nachrichten`

Pending-, sending- oder failed-Outbox-Zeilen erscheinen **nicht** in der Chatlisten-Vorschau. Die Vorschau basiert ausschließlich auf gespeicherten bestätigten `raw_messages`. Pending/failed Nachrichten erscheinen im geöffneten Chatbildschirm in der lokalen kombinierten Nachrichtenliste.

Für strikte Chats liest die Chatliste **nicht** den Projektor, sondern die Zustandszeile in `chat_projection`: `lastText`, `lastAuthor`, `lastTime` und `displayName`. Damit kostet die Liste keinen Projektionslauf pro Chat. Fehlt die Zustandszeile noch (der Neuaufbau läuft erst nach dem nächsten Poll) oder ist ihre Version veraltet, zeigt die Liste `firstSeenAt` als Zeit und `Noch keine Nachrichten` als Text; der nächste Neuaufbau meldet sich über `StorageEvents.emitChatData` und die Liste lädt neu. Der Listenname eines strikten Chats kommt aus `display_name`, damit eine Umbenennung ohne Projektion sichtbar wird.

Quellen: [src/utils/chat-list-view.ts](/src/utils/chat-list-view.ts), [src/app/(tabs)/index.tsx](/src/app/(tabs)/index.tsx), [src/hooks/use-chat-previews.ts](/src/hooks/use-chat-previews.ts).

## Strikte Chats

- Strikte Chats werden nur am Chatnamen erkannt (gültiger `[cc1.<base64>] Anzeigename`-Header, Art passend zum `directchat`-Flag, nie Chat 0) und über den Projektor gelesen: Der Chatbildschirm lädt Chat, Mitglieder und alle Zeilen und zeigt Zeitachse, Reaktionen und Tags aus `projectChat` statt aus den Rohzeilen. Die Chatliste zeigt als Vorschau die neueste sichtbare Nachricht (nicht gelöscht, kein Außenstehender) samt ihrer Zeit, gelesen aus der Zustandszeile in `chat_projection`; Reaktionen, Tags und Systemzeilen verschieben den Chat damit weder nach oben noch in den Vorschautext. Die Suche in strikten Chats findet bearbeitete Texte über die Projektion und Tag-Anzeigen über `message_tags`, aber keine gelöschten Nachrichten, keine Base64-Rohdaten und keine Reaktionszeilen.
- Tag-Filter im strikten Chat: Die Filterleiste (`MessageTagFilter`) zeigt `projectionTagList(projection)`, also die Tags der laufenden Projektion. Ein gewählter Tag filtert die Zeitachse über `filterTimelineByTag` gegen `projection.tags`; es gibt dafür keine Tabellenabfrage, und wartende Tag-Änderungen aus der Outbox wirken sofort. Verglichen wird über `tagKey`, die Schreibweise des Chips muss also nicht der des Ereignisses entsprechen.
- Senden, Antworten, Reaktionen und Tags laufen in strikten Chats als Ereignisse durch die Outbox, auch offline. Die Anzeige erfolgt sofort über ein Overlay: Die Outbox-Zeilen werden dem Projektor als virtuelle Zeilen des Absenders angehängt, sodass eine wartende Nachricht, Reaktion oder Tag-Änderung schon vor der Serverantwort sichtbar ist. Sobald die echte Zeile eintrifft, blendet der Projektor das Duplikat über `(Autor, ID)` aus.
- Fehlgeschlagene Änderungen, die keine Nachricht sind (Reaktionen, Tags), erscheinen nicht als Blase, sondern als Banner über dem Composer mit „Verwerfen“; der Knopf verwirft alle fehlgeschlagenen Ereignisse dieses Chats. Fehlgeschlagene Nachrichten zeigen ihren Fehler in der Blase und lassen sich dort einzeln verwerfen.
- Ereignisse in strikten Chats laufen durch die Outbox und überstehen Neustarts: Die Zeile enthält den fertigen Wire-Text, wird wie eine Textnachricht wiederholt und beim nächsten Öffnen aus einem `sending`-Zustand zurückgesetzt.
- Ein erneuter Versand ist idempotent, weil die Ereignis-ID gleich bleibt: Sie ist die `clientMessageId` der Outbox-Zeile, sodass ein Wiederholungsversuch byte-identischen Text sendet und der Projektor das Duplikat über `(Autor, ID)` ausblendet.
- Anlegen und Beitreten strikter Chats ist hinter `STRICT_CHATS_ENABLED` (Standard: aus) verborgen. Ist das Flag an, baut die App den Chatnamen mit `strictChatName`: `<` und `>` werden entfernt, Leerraum wird zusammengefasst, der Name wird auf 100 Einheiten gekürzt (ohne Surrogatpaar zu trennen) und muss danach mindestens 2 Zeichen haben.
- Nach dem Anlegen liest die App den gespeicherten Namen erneut. Weicht er vom gesendeten Namen ab, löscht sie den Chat wieder (best effort) und meldet „Der Server hat den Chatnamen verändert. Der Chat wurde nicht angelegt.“
- War die Aktualisierung der Chatliste offline, entfällt diese Prüfung: Der lokale Name ist dann unbekannt, und der nächste Sync repariert den Zustand.
- Erst nach erfolgreicher Prüfung wird genau ein `joined`-Ereignis in die Outbox gelegt. Schlägt das Einreihen fehl, gilt das Anlegen trotzdem als erfolgreich; die Selbstheilung des nächsten Syncs reiht das fehlende `joined` erneut ein. Ein Direktchat läuft in der Reihenfolge Anlegen, Prüfen, `joined`, Einladen.
- Wer einem strikten Chat beitritt, reiht nach erfolgreichem Beitritt ebenfalls `joined` ein; bei einem fremden Chat (ohne gültigen Header) passiert das nicht.
- Verlassen: In einem strikten Chat sendet die App zuerst `left` und wartet auf den Erfolg, erst danach ruft sie `leavechat` auf. Schlägt das Senden von `left` fehl, bricht das Verlassen ab und die Mitgliedschaft bleibt bestehen. Solange die Outbox noch Zeilen für diesen Chat hat, wird das Verlassen mit „Es warten noch Nachrichten oder Änderungen. Bitte erst senden oder verwerfen.“ abgelehnt, weil diese Zeilen sonst nach `left` gesendet würden und dann zu einem geschlossenen Mitgliedschaftsintervall gehörten. Scheitert `leavechat` nach einem bereits gesendeten `left`, meldet die App den Fehler; das Protokoll sagt dann schon `left`, und die Selbstheilung reiht `joined` erneut ein, falls der Nutzer zurückkommt. Besitzer können den Chat nicht verlassen (Server-Code 461, „Besitzer können den Chat nicht verlassen.“). In einem fremden Chat entfällt das `left`-Ereignis; dort wird nur `leavechat` aufgerufen.
- Selbstheilung: Nach jedem erfolgreichen Sync-Takt prüft die App für jeden beigetretenen, bekannten, nicht verschwundenen strikten Chat, der in diesem Takt mindestens einmal gepollt wurde, ob das letzte eigene Systemereignis fehlt oder `left` ist und keine Outbox-Zeile ein `joined` ist. Dann reiht sie genau ein `joined` ein. Das passiert höchstens einmal pro Chat und Account-Sitzung; die Menge der bereits geheilten Chats stirbt mit der Account-Sitzung. Nie gepollte Chats werden übersprungen, weil ihr Protokoll noch unvollständig sein kann. Fehler eines Chats werden geschluckt und brechen die Heilung der anderen nicht ab.
- Umwandlung eines bestehenden Chats: Ist `STRICT_CHATS_ENABLED` an, wandelt die App jeden Chat, den der Nutzer besitzt, automatisch einmal pro Account-Sitzung in einen strikten Chat um, ohne Nachfrage. Sie sendet dafür genau ein `chat.upgrade`-Ereignis mit `kind` aus dem `directchat`-Flag und `moderation` (in einem Direktchat immer falsch). Das Ereignis geht direkt raus und nicht durch die Outbox: Es entsteht keine wartende Zeile, und pro Erfolg gibt es genau einen Post. Vorher pollt die App den Chat einmal (best effort), damit eine bereits von einem anderen Gerät gesendete Umwandlung zuerst gespeichert wird und der Versuch dann als „bereits strikt“ abgelehnt wird; nach dem Post pollt sie erneut, wodurch die Umwandlungszeile gespeichert wird und der Chat strikt wird. Abgelehnt wird die Umwandlung für Chat 0, für fremde Chats, für nicht aktive Chats (nicht beigetreten, verschwunden oder gelöscht), für bereits strikte Chats und solange die Outbox noch Zeilen für diesen Chat hat („Es warten noch Nachrichten oder Änderungen. Bitte erst senden oder verwerfen.“). Solange der Post und der nachfolgende Poll laufen, lehnt der `ChatWriter` jeden Schreibzugriff auf diesen Chat ab („Der Chat wird gerade in einen strikten Chat umgewandelt. Bitte kurz warten.“), weil er sonst nach dem alten Modus geroutet würde. Ein Chat gilt erst nach einem erfolgreichen Post als behandelt: Wurde er wegen wartender Outbox-Zeilen übersprungen oder ist der Post fehlgeschlagen (offline), versucht es der nächste Takt erneut. Die Menge der behandelten Chats stirbt mit der Account-Sitzung, ein Neustart versucht es also erneut. Ältere Nachrichten bleiben normaler Text; lokale Tags und Reaktionen dieses Chats bleiben gespeichert, werden aber nicht mehr angezeigt, und neue lokale Schreibzugriffe werden abgelehnt.
- Projektion in die Tabellen: Für jeden strikten Chat schreibt die App die aktiven Tags und Reaktionen der Projektion zusätzlich in `message_tags` und `message_reactions` (Spalte `origin = 'event'`) und hält in `chat_projection` genau eine Zustandszeile pro Chat (Version, höchste projizierte ID, Mitglieder-Schlüssel, Vorschau). Strategie ist der vollständige Neuaufbau: Der Dienst lädt Chat, Mitglieder und alle Zeilen, projiziert und ersetzt die `origin = 'event'`-Zeilen des Chats; `origin = 'local'`-Zeilen bleiben unberührt. Die Zustandszeile wird zuletzt geschrieben, damit ein Absturz dazwischen als „veraltet“ gilt und der nächste Auslöser erneut baut. Ausgelöst wird der Aufbau durch einen Poll, der Zeilen eingefügt hat (deckt auch den Neuaufbau nach einem lokalen Reset ab), durch eine gespeicherte Umwandlung, durch eine geänderte Mitgliederliste (Vergleich über den Mitglieder-Schlüssel) und beim Öffnen des Accounts für strikte Chats ohne Zustandszeile oder mit alter Version. Fremde Chats werden nie in die Tabellen projiziert. Die Zeilen sind eine Kopie der Projektion, keine zweite Wahrheit: Der Chatbildschirm liest weiterhin den Projektor, und die Tabellen dienen der chatübergreifenden Suche. Nach jedem erfolgreichen Neuaufbau meldet der Dienst `StorageEvents.emitChatData(chatId)`, damit Chatliste und Suche die neuen Zeilen sehen.
- Chatübergreifende Suche: Tag-Treffer strikter Chats kommen aus `message_tags` (`origin = 'event'`), Text-Treffer weiterhin aus der Projektion, weil nur sie bearbeitete Texte, Löschungen und Außenstehende kennt. Damit ein Tastendruck nicht jeden strikten Chat neu projiziert, hält [src/messaging/projectionMemo.ts](/src/messaging/projectionMemo.ts) einen LRU-Speicher von etwa 8 Projektionen, geschlüsselt nach Chat-ID, Chatname, höchster Zeilen-ID, Mitglieder-Schlüssel, `strictFromId` und eigener Userid. Die Suche und die `joined`-Selbstheilung nutzen ihn; der Chatbildschirm behält seinen eigenen Projektor, weil das Pending-Overlay nicht aus Tabellen kommen kann.
- Unwirksame Altzeilen: Die vor der Umwandlung lokal gesetzten Tags und Reaktionen eines Chats bleiben als `origin = 'local'` gespeichert, werden aber in einem strikten Chat nicht mehr angezeigt und nicht mehr fortgeschrieben. Sie werden bewusst nicht gelöscht (kein Datenverlust, ADR-006 Regel 10) und verschwinden erst mit dem Chat oder dem Account.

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
- Chats, die aus `getchats` verschwinden und mindestens eine gespeicherte Nachricht haben, werden höchstens alle 10 Minuten mit `getmessages(fromid = polledUpTo - 1)` geprüft. Eine leere Antwort markiert den Chat als gelöscht; Nachrichten in der Antwort bedeuten, dass der Chat noch lesbar ist und der Nutzer ihn vermutlich verlassen hat.
- Chats ohne gespeicherte Nachrichten werden nicht geprüft. Bereits als gelöscht markierte Chats werden nicht erneut geprüft. Ein Chat, der in einem späteren `getchats`-Snapshot wieder auftaucht, wird wieder aktiv.
- Chats werden nie automatisch gelöscht oder gepurgt. Der lokale Verlauf bleibt bei entfernten und gelöschten Chats lesbar; ein Administrator, der die Cursor-Nachricht entfernt hat, kann ohne neuere Nachricht fälschlich als Löschung erkannt werden, was wegen des erhaltenen Verlaufs unkritisch ist.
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
- Tags, Reaktionen und der Lernstatus sind gerätelokal und liegen in der Account-Datenbank; sie gehen mit der lokalen Datenbank verloren (im Web-Memory-Fallback nach einem Neuladen).
- `Logout` löscht Token und aktive Auswahl, behält aber Registry-Account und Account-Datenbank.
- `Deregister`/Account löschen löscht zuerst nach Servererfolg Secrets, Registry-Eintrag und lokale Account-Daten; bei Netzwerk- oder Serverfehler bleibt lokal alles unverändert.

Quellen: [src/storage/accountStorageManager.ts](/src/storage/accountStorageManager.ts), [src/storage/db/openDatabase.ts](/src/storage/db/openDatabase.ts), [src/session/sessionService.ts](/src/session/sessionService.ts), [docs/adr/adr-003_web-secret-storage.md](/docs/adr/adr-003_web-secret-storage.md).

## Bekannte Grenzen

- Die lokale Datenbank ist nicht verschlüsselt.
- Auf dem Web liegen Tokens und Admin-Schlüssel im `localStorage`; jedes Skript auf derselben Origin kann sie lesen (ADR-003).
- Mehrere Browser-Tabs haben keine durchgehende Lock-/Race-Vermeidung für Session- und Storage-Zugriffe.
- Kein Push.
- Keine Ende-zu-Ende-Verschlüsselung.
- Ein strikter Chat ohne Zustandszeile in `chat_projection` (frisch angelegt, noch kein Poll) zeigt in der Chatliste `firstSeenAt` und „Noch keine Nachrichten“ und liefert keine Tag-Treffer in der chatübergreifenden Suche, bis der Neuaufbau gelaufen ist. Das Fenster schließt sich mit dem nächsten Poll oder dem nächsten Öffnen des Accounts.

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
| O-31 | Fremd-Chat | In einem normalen Chat eine Nachricht senden und offline eine weitere bis `failed` bringen | Gesendete Nachrichten bieten kein Bearbeiten und kein Löschen; die fehlgeschlagene Blase bietet „Bearbeiten“ und „Verwerfen“ |  |  |  |
| O-32 | Bearbeiten abbrechen | Bearbeiten öffnen, dann antworten oder Tags bearbeiten | Der Bearbeiten-Modus endet und der vorherige Entwurf steht wieder im Composer |  |  |  |
| O-33 | Vorschau und Suche nach dem Bearbeiten | Eine Nachricht bearbeiten und danach die Chatliste und die Suche prüfen | Vorschau und Suchtreffer zeigen den neuen Text; die Suche findet den Platzhalter „Nachricht gelöscht“ nicht |  |  |  |
| O-34 | Automatische Umwandlung eines eigenen Chats | `STRICT_CHATS_ENABLED` lokal auf wahr setzen, mit einem eigenen Fremd-Chat (drei alte Nachrichten) anmelden und einen Sync-Takt abwarten | Genau ein `chat.upgrade`-Ereignis wird gesendet, keine Outbox-Zeile entsteht dafür, die drei alten Nachrichten bleiben normaler Text und neue Nachrichten laufen als Ereignisse; ein zweites Gerät zeigt dasselbe |  |  |  |
| O-35 | Fremder Chat bleibt fremd | Mit einem Chat, in dem der Nutzer nur Mitglied ist, anmelden und einen Sync-Takt abwarten | Kein `chat.upgrade`-Ereignis; der Chat bleibt im Klartext-Modus |  |  |  |
| O-36 | Umwandlung offline | Flugmodus einschalten, App neu starten und einen Sync-Takt abwarten | Kein Ereignis wird gesendet, der Chat bleibt fremd, es entsteht keine wartende Outbox-Zeile; nach dem Wiederverbinden wandelt der nächste Takt den Chat um |  |  |  |
| O-37 | Umwandlung bei nicht leerer Outbox | Im Flugmodus eine Nachricht in einem eigenen Fremd-Chat einreihen, dann wieder verbinden | Die Umwandlung wird abgelehnt, solange die Zeile wartet; die Nachricht wird normal gesendet und erst danach wandelt ein späterer Takt den Chat um |  |  |  |
| O-38 | Lokale Tags und Reaktionen nach der Umwandlung | Vor der Umwandlung in einem eigenen Fremd-Chat einen lokalen Tag und eine Reaktion setzen, dann umwandeln lassen | Tag und Reaktion werden nicht mehr angezeigt, bleiben aber gespeichert; ein neuer lokaler Tag wird abgelehnt, ein Tag als Ereignis funktioniert |  |  |  |
| O-39 | Umwandlung in einem Direktchat | Einen eigenen Direktchat umwandeln lassen | Das Ereignis trägt `kind: direct` und `moderation: false`; der Chat wird strikt |  |  |  |
| O-40 | Fremd-Client-Sicht auf die Umwandlung | Die Rohzeilen des Chats über curl oder die Backup-Oberfläche lesen | Die Umwandlungszeile ist `cc1.…`-Text, nichts ist beschädigt, ältere Zeilen sind unverändert |  |  |  |
| O-41 | Chatliste ohne Projektion | Drei strikte und drei fremde Chats anmelden, Chatliste öffnen und in einem strikten Chat eine Reaktion setzen | Vorschau, Zeit und Reihenfolge stimmen; die Reaktion verschiebt den Chat nicht und ändert den Vorschautext nicht |  |  |  |
| O-42 | Chatübergreifende Suche nach einem Tag | Im Suchfeld `Prüfung` tippen, während mehrere strikte Chats gespeichert sind | Treffer aus strikten Chats erscheinen; schnelles Tippen friert die Web-App nicht ein (Projektion kommt aus dem LRU-Speicher) |  |  |  |
| O-43 | Tag-Filter im strikten Chat | In einem strikten Chat einen Tag-Chip wählen und wieder `Alle Nachrichten` | Nur Nachrichten mit diesem Tag bleiben sichtbar; eine wartende Tag-Änderung wirkt sofort; ohne Treffer erscheint „Keine Nachrichten mit diesem Tag“ |  |  |  |
| O-44 | Umbenennung im strikten Chat | In einem strikten Chat umbenennen und zur Chatliste zurückkehren | Die Liste zeigt den neuen Namen aus `display_name`, ohne dass die Chatliste projiziert |  |  |  |
