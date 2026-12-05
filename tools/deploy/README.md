# Testumgebung und Freigabe

Zwei Instanzen auf dem Server (192.168.0.73):

| | Verzeichnis | Adresse | Compose-Projekt | Code |
|---|---|---|---|---|
| Prod | `/opt/stacks/fmis` | fmis.riedackerhof.ch | `fmis-app` | nur freigegebene Commits |
| Test | `/opt/stacks/fmis-dev` | fmis.dev.riedackerhof.ch (alter Name dev-fmis.riedackerhof.ch gilt weiter) | `fmis-dev` | folgt `main` automatisch |

## Ablauf

1. Commit auf `main` und push.
2. Die Testumgebung holt ihn innerhalb von 2 Minuten (cron, `fmis-deploy.sh dev`):
   Prod-Datenbank abziehen und in die Testumgebung einspielen, Code ziehen, neu bauen,
   Gesundheitsprüfung. Die Geräte auf dev-fmis verwerfen beim nächsten Öffnen ihre lokale
   Kopie (neuer Datenstand, `core/frontend/src/instance.ts`).
3. Prüfen auf fmis.dev.riedackerhof.ch (gelbes Band «Testumgebung»).
4. Ein Admin gibt frei: Verwaltung → 🚀 Freigabe → Knopf gedrückt halten. Die Anfrage landet
   im Briefkasten `/opt/stacks/fmis-dev/freigabe/`.
5. Prod holt sie innerhalb einer Minute ab (cron, `fmis-deploy.sh freigabe`): Sicherung nach
   `~/backups/fmis-<zeit>-freigabe-<commit>.sql.gz`, genau diesen Commit einspielen, neu bauen,
   prüfen. Startet Prod nicht, geht der Code auf den alten Stand zurück (die Datenbank
   bleibt, die Sicherung liegt bereit). Das Ergebnis steht auf der Seite Freigabe.

Alte Sicherungen werden nach jedem erfolgreichen Deploy ausgedünnt (`fmis-deploy.sh sicherungen`
zeigt, was wegfiele, `… sicherungen --los` führt es von Hand aus): jünger als 10 Tage bleiben alle,
von 10 bis 100 Tagen die neueste je Kalenderwoche, danach die neueste je Monat. Die neueste
Sicherung bleibt immer. Betroffen sind nur `fmis-*.sql`, `fmis-*.sql.gz`, `fmis-*.dump` in
`~/backups` und, als eigene Reihe, `fmis-fotos-*.tgz`. Nach jedem Build entfernt das Skript
ausserdem die alten, unbenannten Images des eigenen Compose-Projekts.

Freigeben geht nur für den Commit, der gerade auf der Testumgebung läuft, und nur vorwärts
(der Prod-Stand muss darin enthalten sein). Von Hand, ohne App:

    /opt/stacks/fmis-dev/tools/deploy/fmis-deploy.sh freigeben         # Stand der Testumgebung
    /opt/stacks/fmis-dev/tools/deploy/fmis-deploy.sh dev --immer       # frische Prod-Daten ohne neuen Commit

**Nie `git pull` in `/opt/stacks/fmis`.** Prod ändert sich nur über die Freigabe.

## Testumgebung und echte Daten

Die Testumgebung enthält echte Betriebs- und Personendaten. Darum:

- Zugang nur über Authelia, auch für die Oberfläche (`TRAEFIK_APP_MIDDLEWARES=authelia-chain@file`).
- Mail nur an `MAIL_ALLOWLIST` (Testpostfächer), alles andere wird verworfen
  (`core/backend/fmis_core/email.py`). Benachrichtigungen erscheinen trotzdem unter der Glocke.
- Eigenes `JWT_SECRET`: Anmeldungen von Prod gelten hier nicht und umgekehrt.
- Daten fliessen nur Prod → Test; das Skript prüft vor dem Löschen, dass die Ziel-Datenbank
  zum Projekt `fmis-dev` gehört.

## Einrichten (einmalig)

    cd /opt/stacks && git clone https://github.com/martinzbinden/fmis.git fmis-dev
    cp fmis/docker-compose.override.yml fmis-dev/      # Härtung wie Prod
    mkdir -m 777 fmis-dev/freigabe                     # Backend (root ohne Capabilities) schreibt Anfragen

`.env` der Testumgebung (Werte aus Prod übernehmen, wo nicht anders angegeben):

    COMPOSE_PROJECT_NAME=fmis-dev
    COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml:docker-compose.dev.yml
    ROUTER=fmis-dev
    DOMAIN=fmis.dev.riedackerhof.ch
    PUBLIC_URL=https://fmis.dev.riedackerhof.ch
    DOMAIN_ALIAS=dev-fmis.riedackerhof.ch              # alter Name, antwortet weiter
    TRAEFIK_APP_MIDDLEWARES=authelia-chain@file
    MAIL_ALLOWLIST=testuser1@riedackerhof.ch,testuser2@riedackerhof.ch
    JWT_SECRET=<neu>
    POSTGRES_PASSWORD=<neu>
    # wie Prod: TRAEFIK_*, SMTP_*, LOGIN_DOMAINS, SSO_ENABLED, INITIAL_ADMIN_EMAIL, SESSION_TTL_DAYS

Ausserhalb dieses Repos (eingerichtet 2026-11-15, Details in `/opt/gateway/docs/sicherheitskonzept.md`):

- **Authelia** (erste Instanz, CT106): Regel für `dev-fmis.riedackerhof.ch`, `two_factor`, nur Gruppe
  `admin-it` (die frühere Gruppe `admins` gibt es nicht mehr). Ohne Regel antwortet die Testumgebung
  mit 403. Skript: `/opt/gateway/docs/authelia-dev-fmis-regel.sh`.
- **Pi-hole** (Raspi und Replikat CT107): `dev-fmis.riedackerhof.ch` → `192.168.0.73` (Traefik).
  Skript: `/opt/gateway/docs/pihole-dev-fmis.py`.
- **Kein öffentlicher DNS-Eintrag:** Der Wildcard bei KAS zeigt nicht auf den Homeserver, die
  Testumgebung ist darum nur im Heimnetz erreichbar. Das ist Absicht: Sie läuft mit Code vor der
  Produktion, die API-Pfade laufen ohne Authelia, und die Bremse für den Mail-Link (`rl-fmis-auth`
  in `/opt/gateway/traefik-dynamic/sicherheit.yml`) gilt nur für `fmis.`. Vor einem öffentlichen
  CNAME `dev-fmis` → `523.riedackerhof.ch` zuerst diese Bremse für `dev-fmis.` ergänzen.
- **Zertifikat:** Das Wildcard-Zertifikat `*.riedackerhof.ch` deckt `dev-fmis.` ab.
- **Name in der dev-Zone (seit 2026-12-05):** `fmis.dev.riedackerhof.ch` ist der Hauptname (`DOMAIN`,
  `PUBLIC_URL`), `dev-fmis.` bleibt als `DOMAIN_ALIAS`. Für `*.dev.riedackerhof.ch` stehen am Gateway
  schon Zertifikat, Pi-hole-Eintrag, Authelia-Regel (`two_factor`, `admin-it`) und die Schleuse, die
  jeden Namen der Zone von ausserhalb des Heimnetzes sperrt (`/opt/gateway/docs/dev-umgebung-gateway.md`).
  Nach der Anmeldung im Portal und über den Mail-Link landet man immer auf dem Hauptnamen.

Dann `fmis-deploy.sh dev --immer` und die zwei cron-Zeilen aus dem Kopf von `fmis-deploy.sh`.

## Fotos (Volume `photos_data`, auf Prod `fmis-app_photos_data`)

Fotos zu Arbeiten, Betriebs- und Stalljournal liegen als Dateien im Volume `photos_data` (im Container `/data/photos`,
`core/backend/fmis_core/photo_files.py`), nicht in der Datenbank. Die Sicherung bei jeder Freigabe (`pg_dump`) enthält
sie darum nicht: Fotos sind zweite Priorität und werden getrennt (oder gar nicht) gesichert.

- Ablage: `/data/photos/<modul>/<JJJJ>/<MM>/<id>.webp` und Vorschau `<id>-t.webp`.
- Sichern, z.B. wöchentlich: `docker run --rm -v fmis-app_photos_data:/p -v ~/backups:/b alpine tar czf /b/fmis-fotos-$(date +%Y%m%d).tgz -C /p .`
- Archivieren: einen ganzen alten Ordner (z.B. `betrieb/2026`) aus dem Volume wegschieben. Die App zeigt dann
  «archiviert»; die Angaben (wer, wann, wozu) bleiben in der Datenbank.
- Ältere Fotos der Milchtiere (vor 11.2026) liegen noch in der Datenbank (`journal_photo_data`), neue als Dateien.
- Die Testumgebung hat eigene, leere Fotos: Prod-Fotos erscheinen dort als «noch nicht hochgeladen».

## Anonymisierung für die gemeinsame Testumgebung (`anonym.toml`)

Die gemeinsame Testumgebung (`fmis.dev.riedackerhof.ch`, Werkzeug im Repo riedackerhof-dev-umgebung) bekommt keine
Prod-Kopie, sondern einen anonymisierten Abzug. `tools/deploy/anonym.toml` sagt für jede Tabelle und jede Spalte, was
damit geschieht (`behalten`, `bereinigen`, `ersetzen:<art>`, `leeren`, ganze Tabelle `leeren = true`). Geschützt werden
Personendaten; Zugangsdaten (Anmelde-Links, Kalender-Links, Mail-Abruf, Shop-Schnittstelle, Lesegerät) werden geleert;
der Verlauf (`data_history`) und Meldungen sind leer. Das Werkzeug bricht ab, wenn eine Spalte fehlt.

**Neue Tabelle oder Spalte (Migration):** in `anonym.toml` eintragen, sonst schlägt der Test fehl:

    python3 -m unittest core.backend.fmis_core.test_anonym_regeln

Faustregel: Schlüssel, Codes, Zahlen, Daten → `behalten`; Freitext und «wer» (`*_by`, Mailadressen) → `bereinigen`;
Name/Mail/Telefon einer Person → `ersetzen:name` / `ersetzen:email` / `ersetzen:telefon`; Bemerkungen über Personen
(Mitarbeitende, Abwesenheiten, Kundschaft) → `leeren` oder `ersetzen:freitext`; Passwörter, Tokens, Zugänge zu
fremden Diensten, Protokolle → `leeren`. Im Zweifel schützen. Tabellen in `dairy` gelten auch für `dairy_schafe`.
Gelöschte Tabellen oder Spalten aus der Datei entfernen (der Test meldet sie ebenfalls).
