# Inventar-Export: Futterlager-Bestand per Stichtag

Die Buchhaltung (Repo fibu) holt für den Jahresabschluss den Bestand der Lagerorte (Wiesenjournal → Lager). Nur lesend.
Das Format der Antwort steht im Repo fibu, `docs/inventar-import-format.md`, Abschnitt fmis-wiesenjournal.

    GET /wiesenjournal/reports/inventar?stichtag=JJJJ-MM-TT
    Authorization: Bearer <FMIS_FIBU_TOKEN>

Der Pfad liegt unter `/wiesenjournal/reports`, das der API-Router in `docker-compose.yml` schon führt.

## Zugang

| Antwort | Grund |
|---|---|
| 404 | `FMIS_FIBU_TOKEN` leer: ausgeschaltet (Vorgabe) |
| 403 | Aufrufer nicht in `FMIS_FIBU_NETZE`, oder Modul Wiesenjournal ausgeschaltet |
| 401 | Token fehlt oder falsch |
| 400 | `stichtag` fehlt oder ist kein Datum |

Die Netzprüfung ist die der KI-Schnittstelle (`fmis_core/ki/regeln.py`): Hinter Traefik zählt der letzte Eintrag von
`X-Forwarded-For`. Vorgabe ist das Heimnetz. Ruft ein Container auf demselben Server ab, kommt er aus dem Docker-Netz; dieses
Netz muss dann in `FMIS_FIBU_NETZE` der `.env` stehen. Darüber sind auch die übrigen Container dieses Netzes zugelassen, sie
brauchen aber ebenfalls das Token.

## Rechnung

`modules/wiesenjournal/backend/app/lager_bestand.py` baut `lagerUebersicht` aus dem AGFF-Spiegel nach
(`agff/lib/lager.ts`): eingelagert + umgelagert ein − verfüttert − umgelagert aus, in kg TS, nur Bewegungen nach «Lager ist
leer». Beide Seiten rechnen in den Tests dieselbe Datei `backend/app/testdaten/lager_inventar.json`. **Nach einem Rückimport
aus dem AGFF-Journal** zeigt `agff/fmis/lagerInventar.test.ts`, ob sich die Rechnung geändert hat.

**Inventur** (`lager_inventuren`, schema/0033, nur FMIS): gemessener Bestand eines Lagerorts an einem Tag.

- Bestand am Tag D = letzte Inventur ≤ D + Zugänge und Umlagerungen − Entnahmen, je nach dem Tag der Inventur. Alles bis und mit
  diesem Tag ist ersetzt, auch ein «Lager ist leer» am selben Tag oder früher. Ein späteres «Lager ist leer» setzt sie ausser Kraft.
- Mehrere Zeilen am selben Tag gelten zusammen (je Futterart eine, bei Doppeln die zuletzt geänderte). Die Art steht in der Zeile
  und zählt für die Verteilung wie ein Zugang; im Hinweis der Position steht «gerechnet ab Inventur vom …».
- Haben alle Lagerorte eine Inventur, entfallen Warnungen zu Bewegungen ohne Lagerort bis zur ältesten dieser Inventuren.
- Im Browser rechnet `agff/fmis/inventur.ts` dasselbe; gemeinsame Sollwerte im Abschnitt `inventur` der Testdatei.

Zusätzlich auf dem Server:

- **Stichtag:** Schnitte und Entnahmen (letzter Tag des Zeitraums) bis und mit Stichtag. Reicht eine Entnahme darüber hinaus,
  zählt sie nicht und wird gemeldet.
- **«Lager ist leer» nach dem Stichtag** gilt nicht. Es wird nur das letzte Datum gespeichert: War das Lager früher schon einmal
  geleert, zählen die Bewegungen davor wieder mit. Darum den Bestand abholen, bevor ein Lager neu als leer gemeldet wird.
- **Futterart:** Der Bestand je Ort wird im Verhältnis der Zugänge auf belüftet, unbelüftet und Silage verteilt. Umgelagertes
  trägt die Art der Ursprungsschnitte, ohne diese die Mischung des Quellorts.
- **Menge (dt):** Dürrfutter lagertrocken mit 88 % TS (`menge` = `kg_ts` ÷ 0.88 ÷ 100, `ts_pct_menge` = 88). Der erfasste
  TS-Gehalt ist der bei der Ernte; feucht eingeführtes, belüftetes Heu (z. B. 60 %) ergäbe damit zu viele dt. Silage: kg TS ÷
  TS-Gehalt der Schnitte (`ts_pct_menge` = null), ohne Angabe 40 % mit Hinweis.
- **`kg_fs_ernte`:** Frischmasse, wie sie geerntet wurde (TS-Gehalt der Schnitte, ohne Angabe 88 % bzw. 40 %); beim Dürrfutter
  nur zur Anzeige.
- **Negative Bestände** sind so eingerechnet und stehen in den Warnungen.
- Alle drei Arten kommen immer, auch mit Menge 0.

Der Bestand gilt für alle Lagerorte zusammen, eine Trennung nach Betrieb gibt es bei den Lagerorten nicht. Zahlen, die auf einem
Gerät noch nicht synchronisiert sind, fehlen.

## Tests

    python -m unittest modules.wiesenjournal.backend.app.test_lager_bestand      # im Backend-Image auch der Zugang
    npx vitest run --config vitest.config.ts lagerInventar inventur              # in frontend/
