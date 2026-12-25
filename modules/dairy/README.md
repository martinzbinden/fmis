# Milchleistung — Milchkühe

Wertet den Herdebuch-/Milchleistungsprüfungs-Export für Milchkühe aus:
kg Fett und kg Eiweiss prominent pro Kuh, plus ein Werkzeug für die
Joghurt-Kuhauswahl (Teilmenge mit mengengewichtetem Ø-Eiweiss ≥ 3.7%).

Fachmodul im gemeinsamen [FMIS-Repo](../../README.md) — Login, Rollen,
Deployment und die App-Shell sind seit dem Merge geteilt (siehe Root-README
und [`core/`](../../core)); dieses README beschreibt nur, was in diesem
Modul (`modules/dairy/`) fachlich/technisch spezifisch ist. Architektur
1:1 gespiegelt von [modules/livestock](../livestock/README.md), eigene
Berechtigungen `dairy:animals:*`, `dairy:milk:*`, `dairy:history:read`,
eigenes Postgres-Schema `dairy`, eigene IndexedDB `idb://dairy`.

## Datenimport

Unter "Kühe" → "Herdebuch-Export importieren" werden alle Dateien eines
ADIS-Herdebuch-Exports ("Datenschnittstelle Rindvieh-Schweiz", Qualitas AG)
ausgewählt und im Browser geparst — die Satzart wird pro Zeile an den
ersten 3 Zeichen erkannt (K01 = Tier-Stammdaten, K33 = alle Milchproben),
nicht am Dateinamen (der weicht in manchen Exportversionen ab, z.B. trägt
eine Datei mit der Endung `.Y01` intern K01-Sätze). Alle anderen Satzarten
(Exterieur, Zuchtwerte, Besamung, Abkalbung, Betriebs-Jahresdurchschnitte
usw.) werden ignoriert — für die aktuellen Features nicht gebraucht.

Wiederholter Import (neuer Export) ist idempotent: Tiere werden über die
Ohrmarke abgeglichen, Milchtests über (Tier, Testdatum) — es entstehen
keine Duplikate. Die hochgeladenen Dateien bleiben lokal im Browser und
landen nie im Projekt oder in git (siehe Root-`.gitignore`: `input/` ist
bewusst ausgeschlossen, falls du dort lokale Kopien des Exports ablegen
willst).

## Deployment & lokale Entwicklung

Es gibt kein eigenständiges Deployment/Dev-Setup für dieses Modul mehr —
Backend und Frontend werden zusammen mit den anderen Modulen als **eine**
App gebaut und deployt. Siehe [Root-README](../../README.md) für
`docker compose up` (Produktion) und den lokalen Dev-Server.

## Milchwägung (Ohrmarkenleser APR600)

Seite „Milchwägung": die Tiere laufen der Reihe nach am Lesegerät vorbei,
der Melkstand hat n Plätze (Standard 12 = eine „Bank"). Die Wägungssitzung
läuft **auf dem Server** (`backend/app/reader.py`: `POST /<instanz>/reader/
session/start|stop|next-bank`, `GET …/session`, SSE `…/session/events`) —
Leser-Verbindung und Keep-alive sind damit unabhängig vom Browser; das Handy
darf die Seite verlassen. Jede Lesung wird sofort als `milking_slots`-Zeile
in die offene `milking_banks`-Zeile geschrieben (Bank voll → nächste Bank
automatisch, „Nächste Bank" schliesst sie auch vorzeitig), der Client zieht
sie per Sync nach (SSE-Tick → sofortiger Pull). Auf dem Melkstand: Häkchen
„gewogen", grosse **Laufnummer** (`animals.lauf_nr`, ADIS K01 283-286),
Ohrmarke/Transponder klein, Notiz je Zeile (wird ins `animal_journal` des
Tiers kopiert), Umsortieren mit sichtbarer Lese-Reihenfolge bis zum
Speichern, Archiv der abgeschlossenen Bänke, manuelle Aufnahme per
Laufnummer/Ohrmarke als Offline-Fallback. Der Server schreibt Slots nur beim
Lesen; alle Änderungen danach macht der Client per Sync (keine Konflikte).

**Direkter Weg (Bluetooth, WLAN direkt), auch ohne Server:** Ist am Handy über «Verbindung» ein direkter Weg gewählt
(`core/frontend/src/directReader/`), nimmt die Seite die Lesungen selbst in pglite auf, nach denselben Regeln wie
`reader.py`/`reader_groups.py` (`frontend/src/lib/directMilking.ts`; Änderungen an den Regeln immer an beiden Orten).
Der Sync bringt sie später zum Server, die Leser-Endpunkte werden nicht benutzt. Anders als am Server endet die Aufnahme
beim Verlassen der Seite. Läuft noch eine Server-Sitzung, muss sie zuerst getrennt werden («Hofnetz trennen»).

## Milch-Cockpit (Seite „Milch", `/<instanz>/milch`)

Tägliche Milchmeldungen in kg, je Instanz (`dairy`, `dairy_schafe`) getrennt. Tabelle `milk_tank_events`
(`schema/0044`), synchronisiert, Rechte `<instanz>:milk:read|write` wie die Milchwägung:

| `kind` | Felder |
|---|---|
| `gemolken` | `total_kg` (Milch gesamt), `tank_kg` (davon in den Tank, 0 erlaubt) |
| `bezug` | `withdrawn_kg`, `purpose` (`verkauf`, `haushalt`, `aufzucht`) |
| `leerung` | `delivered_kg` (abgegebene Menge, optional); die Käserei nimmt immer alles |

Dazu Name, Notiz (höchstens 500 Zeichen) und `source` (`app` oder `public`). Der **Tankinhalt** steht nirgends, er wird
im Browser gerechnet (`frontend/src/lib/milkTank.ts`): `tank_kg` minus `withdrawn_kg` seit der letzten Leerung,
geordnet nach `occurred_at`. Unter 0 zeigt die Seite 0 und „Angaben prüfen".

**Melden ohne Anmeldung** (QR-Code beim Melkstand): Seite `/milchmeldung/<instanz>/<token>`, ohne AppShell und ohne
lokale Datenbank. Standard ist aus; Admins (`core:modules:manage`, frische Portal-Prüfung) schalten sie zuunterst auf
der Seite „Milch" ein, drucken den QR-Code oder erzeugen einen neuen Link (der alte gilt sofort nicht mehr). Das
Token steht im Klartext in `milk_public_link` (`schema/server/0002`, nur auf dem Server, nicht synchronisiert, auf der
Sperrliste der KI-Schnittstelle).

| Endpunkt (`backend/app/milk_public.py`) | |
|---|---|
| `POST /<instanz>/sync/milch/public/{token}` | ohne Anmeldung: `gemolken` oder `bezug` speichern |
| `GET`, `PUT /<instanz>/sync/milch/link` | Link lesen, `{"enabled": true/false}` |
| `POST /<instanz>/sync/milch/link/renew` | neues Token |

Die Pfade liegen unter `/sync/`, weil die Traefik-Regel in `docker-compose.yml` nur aufgezählte Pfade zum Backend
leitet. Ohne Anmeldung lässt sich nichts lesen, die Antwort enthält nur die eigenen Eingaben. Falsches Token,
ausgeschaltete Meldung und ausgeschaltetes Modul geben dasselbe 404.

- Grenzwerte (`milk_report.py`): gesamt über 0 bis 3000 kg, Tank 0 bis gesamt, Bezug über 0 bis 10 kg (in der App bis
  200), Name 2–60 Zeichen, Datum heute oder die letzten 2 Tage (Europe/Zurich). Für einen früheren Tag gemeldet gilt
  12:00 Uhr als Zeitpunkt.
- Drosselung, nur im Speicher des Prozesses: je Internetanschluss 30 Versuche pro Stunde (auch mit falschem Link), je
  Instanz 30 Meldungen pro Stunde und 100 pro 24 Stunden, danach 429.
- Dieselbe Meldung nach einem Netzunterbruch nochmals gesendet (gleiche `id` vom Gerät) zählt nur einmal.
