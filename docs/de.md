# Kick

## Überblick

Diese Integration verfolgt die [Kick](https://kick.com)-Kanäle deiner Wahl: Ist der Streamer live, wie viele Zuschauer, welche Kategorie, der Titel des Streams und wann er begonnen hat. Jeder Kanal wird zu einem Gladys-Gerät, Szenen können starten, wenn ein Stream beginnt, endet oder die Kategorie wechselt, und ein Dashboard-Widget listet die Kanäle mit dem Vorschaubild des Streams.

Die Integration nutzt die offizielle öffentliche Kick-API (nur lesend, öffentliche Daten). Es wird kein Kick-Konto verknüpft.

Ohne echte Kick-Anwendung entwickelt: Die Tests laufen gegen eine simulierte API, die der offiziellen Dokumentation folgt. Rückmeldungen sind willkommen.

## Voraussetzungen

- Gladys 5.3.0 oder neuer.
- Ein Kick-Konto mit aktivierter Zwei-Faktor-Authentifizierung (Kick verlangt sie für die Entwicklereinstellungen).
- Eine Kick-App: auf kick.com **Einstellungen → Entwickler → App erstellen**. Beliebiger Name, beliebige Weiterleitungs-URL (zum Beispiel `http://localhost`), kein Scope nötig. Notiere dir ihre **Client-ID** und ihr **Client-Secret**.

## Konfiguration

| Feld                         | Beschreibung                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Client-ID                    | Client-ID deiner Kick-App.                                                                                                     |
| Client-Secret                | Client-Secret deiner Kick-App (als Geheimnis gespeichert).                                                                     |
| Kanäle                       | Zu beobachtende Kanäle, durch Kommas getrennt: Namen (`xqc`), `@Namen` oder `kick.com`-Links. Höchstens 50.                    |
| Aktualisierungsintervall (s) | Wie oft Kick abgefragt wird, von 120 s (Standard) bis 3600 s.                                                                  |
| Sprache der Funktionsnamen   | Sprache der Funktionsnamen und der Startzeit des Streams (standardmäßig Französisch). Beim Hinzufügen eines Geräts festgelegt. |

Speichere und klicke dann auf **Verbindung testen**: Die Meldung sagt, wie viele Kanäle beobachtet werden und live sind, und nennt die Kanäle, die Kick nicht kennt. Öffne danach den Reiter **Entdeckung** und füge die gewünschten Kanäle als Geräte hinzu.

## Geräte

Ein Gerät pro Kanal, „Kick <Kanal>“ genannt, alle Funktionen nur lesend:

| Funktion      | Typ         | Wert                                                                    |
| ------------- | ----------- | ----------------------------------------------------------------------- |
| Live          | an/aus      | 1, solange der Kanal streamt                                            |
| Zuschauer     | Zähler      | aktuelle Zuschauerzahl, 0 offline                                       |
| Live seit     | Dauer (min) | Minuten seit Beginn des Streams, 0 offline                              |
| Stream-Titel  | Text        | Titel des aktuellen (oder letzten) Streams                              |
| Kategorie     | Text        | Kategorie des aktuellen (oder letzten) Streams                          |
| Stream-Beginn | Text        | Beginn des aktuellen (oder letzten) Streams, in der Zeitzone von Gladys |

Offline bleiben Titel, Kategorie und Beginn des letzten Streams angezeigt. Ein Gerät folgt seinem Kanal, auch wenn der Streamer den Kanalnamen ändert.

## Widget

Das Widget **Kick-Kanäle** zeigt, wie viele Kanäle live sind, und eine Zeile pro Kanal: Vorschaubild des Streams (oder Profilbild offline), LIVE-Abzeichen, Kategorie und Zuschauer. Ein Tippen öffnet den Stream-Titel und einen Link zum Kanal. Eine Schaltfläche **Aktualisieren** fragt Kick sofort ab.

Einstellungen: angezeigte Kanäle (alle wenn leer), nur Live-Kanäle, Live-Zähler anzeigen, Vorschaubilder anzeigen, Schaltfläche Aktualisieren anzeigen. Ein in Gladys hinzugefügter Kanal erscheint unter dem dort vergebenen Namen. Höchstens acht Kanäle werden aufgelistet, die übrigen unter der Liste gezählt.

## Szenen-Auslöser

| Auslöser                | Wann                                               | Filter                | Variablen                                  |
| ----------------------- | -------------------------------------------------- | --------------------- | ------------------------------------------ |
| Kick-Stream gestartet   | ein beobachteter Kanal geht live                   | Kanal, Kategorie      | Kanal, Stream-Titel, Kategorie, Link       |
| Kick-Stream beendet     | ein beobachteter Kanal beendet seinen Stream       | Kanal                 | Kanal, Stream-Dauer (min)                  |
| Kick-Kategorie geändert | ein Live-Kanal wechselt zu einer anderen Kategorie | Kanal, neue Kategorie | Kanal, neue und vorherige Kategorie, Titel |

Der Kategorie-Filter vergleicht den genauen Namen, den Kick anzeigt (zum Beispiel `Just Chatting`). Ein Stream, der beim Start der Integration schon läuft, löst „Stream gestartet“ nicht aus; einer, der begonnen hat, während Gladys aus war, schon, bei der ersten Abfrage.

## Szenen-Aktionen

- **Kick-Kanal prüfen**: Ist ein beliebiger öffentlicher Kanal (beobachtet oder nicht) gerade live? Ausgaben: live, Kanal, Zuschauer, Stream-Titel, Kategorie, live seit (min). Ein unbekannter Kanal lässt die Aktion fehlschlagen.
- **Kick-Kanäle aktualisieren**: fragt die beobachteten Kanäle sofort ab, damit die nächsten Aktionen der Szene frische Werte sehen. Ausgabe: Anzahl der Live-Kanäle.

## Konfigurationsaktion

**Verbindung testen** prüft Client-ID und Client-Secret, liest die beobachteten Kanäle und antwortet in Grün. Ein abgelehnter Schlüssel, ein nicht erreichbares Kick, kein Kanal oder ein unbekannter Kanalname erscheinen in Rot.

## Aktualisierung und Kick-Grenzen

Jede Aktualisierung sendet eine einzige Anfrage an `/public/v1/channels` für alle beobachteten Kanäle (höchstens 50). Kick veröffentlicht kein Anfragekontingent; die standardmäßigen zwei Minuten bleiben weit von jeder vernünftigen Grenze entfernt. Antwortet Kick mit „zu viele Anfragen“ (429), wartet die Integration die von Kick genannte Zeit (standardmäßig fünf Minuten), bevor sie wieder abfragt, und zeigt das im Konfigurationsbildschirm an. Das App-Token wird automatisch erneuert. Ein Stream gilt erst nach zwei Abfragen in Folge ohne ihn als beendet: „Stream beendet“ kommt also ein bis zwei Intervalle nach dem echten Ende.

Die Nutzung der API unterliegt den Entwicklerbedingungen von Kick.

## Fehlerbehebung

- **„Kick hat die Client-ID oder das Client-Secret abgelehnt“**: kopiere sie erneut aus Einstellungen → Entwickler; ein neu erzeugtes Secret ersetzt das alte.
- **„Auf Kick nicht gefunden“**: prüfe den Kanalnamen in der Adresse der Kanalseite (`kick.com/<Name>`).
- **„Kick begrenzt gerade die Anfragen“**: warte ein paar Minuten und erhöhe das Intervall, wenn es öfter passiert.
- **Kein Wert bei einem neuen Gerät**: Die Werte kommen sofort beim Hinzufügen des Geräts, dann bei jeder Aktualisierung.

## Grenzen

- Nur öffentliche Daten: kein Chat, keine Follower, Abos oder Ereignisse.
- Höchstens 50 Kanäle.
- Ein Stream, der zwischen zwei Aktualisierungen beginnt und endet, wird nicht gesehen.
- Kick liefert keine Stream-IDs: Zwei Streams werden an ihrer Startzeit unterschieden.
- Nicht mit Kick verbunden und nicht von Kick unterstützt.
