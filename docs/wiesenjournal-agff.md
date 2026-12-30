# Wiesenjournal: Rückimport aus dem AGFF-Journal

Stand 11.12.2026, AGFF-Commit d84867c (0.65.0); erster Rückimport 16.11.2026 auf d3ea5c2 (0.23.3).

Das AGFF-Wiesenjournal ([github.com/AGFF-ADCF-APF/agff-app-journal](https://github.com/AGFF-ADCF-APF/agff-app-journal),
EUPL-1.2) entstand am 12.11.2026 aus diesem Modul (FMIS 59425bb) und wurde dort als Web-App ohne Server weiterentwickelt.
Seine Seiten kommen jetzt zurück ins FMIS, **ohne sie umzuschreiben**: Sie liegen als Spiegel unter
`modules/wiesenjournal/frontend/src/agff/`, und eine Brücke verbindet sie mit Datenbank, Sync, Verlauf und Adressen des FMIS.
So lassen sich spätere AGFF-Neuerungen mit einem Befehl holen.

## Aufbau

```
modules/wiesenjournal/frontend/src/agff/
  HERKUNFT.json        Quelle, Commit, Einstiege, «lokal», «ausgeschlossen», Dateiliste des Spiegels
  LICENSE              EUPL-1.2 (wie das ganze FMIS)
  agff.css             Bausteine .btn/.chip/.card/.inp und Druckformat (aus index.css, eingebunden in frontend/src/index.css)
  pages/ components/ lib/ hooks/ db/ types.ts test/   Spiegel – nie von Hand ändern
  db/db.ts             lokal: öffnet den AGFF-Store mit pglite statt IndexedDB
  pages/MorePage.tsx   lokal: «Mehr» ohne Konto/Cloud/Sicherung, ohne Ernte (mit Lager und Weideleistung)
  components/ParzellenAnlegen.tsx   lokal: Parzellen kommen im FMIS aus GELAN (Seite Parzellen)
  components/Konto.tsx, components/LoginAngebot.tsx, lib/demoAnsicht.ts   lokal: Platzhalter (kein AGFF-Konto, kein
                       Login-Angebot, keine Demo-Ansicht im FMIS)
  components/RausPruefung.tsx   lokal: zeigt nichts (RAUS-Prüfung macht das Auslaufjournal im Modul Tiere)
  components/LaufhofErinnerung.tsx   lokal: zeigt die Erinnerung «Laufhof nachtragen» des Moduls Tiere
  fmis/                FMIS-eigen, vom Werkzeug nie angefasst
    router.tsx         react-router-dom für den Spiegel: «/tag» → /wiesenjournal/heute usw.
    persist.ts         Speicher hinter dem Store: Laden aus pglite, Schreiben über core/writer (Outbox, Verlauf, Rückgängig)
    abbildung.ts       Zeilen FMIS ↔ AGFF (+ Tests), Herden aus dem Modul Tiere
    auslaufAussen.ts   Laufhof aus den Tiergruppen für den Erweiterungspunkt Store.auslaufVonAussen (+ Tests)
    globals.d.ts       Bau-Konstante __OFFLINE__ (in vite.config.ts/vitest.config.ts auf true gesetzt)
    AgffSeite.tsx      öffnet den Store vor der ersten Seite
    inventur.ts        Bestand ab Inventur je Lagerort (+ Tests)
    LagerMitInventur.tsx, InventurDialog.tsx   Lager-Seite mit «Bestand mit Inventur» darüber, Eingabe
    JahrWahl.tsx       Leiste «Saison ‹ 2026 ›» über Jahr, Raster plus, Drucken, Fragen (setzt hooks/useYear)
```

Der AGFF-Store hält alle Journal-Zeilen im Speicher, die Seiten lesen synchron. Im FMIS lädt `persist.ts` beim ersten
Öffnen die Tabellen des Wiesenjournals und die Herdengruppen. Jede Änderung geht sofort in den Speicher und dann über den
gewohnten Schreibweg in pglite. Ändert sich etwas von aussen (Sync, eine andere FMIS-Seite, Rückgängig), lädt die Brücke
neu und übernimmt nur, was neuer ist. Schreibt eine AGFF-Seite in eine Tabelle, die es im FMIS nicht gibt, meldet die
Brücke einen Speicherfehler, statt die Änderung still zu verlieren.

### Auslauf aus den Tiergruppen (Erweiterungspunkt «Auslauf von aussen»)

Ab dem Stichtag (`GRUPPEN_MASSGEBLICH_AB` in `lib/auslaufWirksam.ts`) bestimmen die Tiergruppen den Laufhof je Kategorie
allein. Seit AGFF 0.65 hat der Store dafür einen Erweiterungspunkt (`Store.auslaufVonAussen`, Beschreibung
`docs/einbettung.md` im AGFF-Repo): `fmis/persist.ts` setzt beim Öffnen und nach jeder Änderung der Herdendaten eine
Funktion (Tag, Kategorie) → `{ wert, titel, teilmenge, link }` aus `massgeblicheGruppen` (`fmis/auslaufAussen.ts`, Nachschlagen
in einer Map). Raster, Tagesmeldung, Laufhof-Auswahl, Heute, Automatik, «wie gestern» und Druck zeigen dann den Wert der
Gruppen (grau kursiv, bernstein bei Mehrheit) mit «im Auslaufjournal ändern» (→ /tiere/auslauf) und schreiben diese Felder
nicht. Steht in der Tagesmeldung etwas anderes, sagt der Titel «Tagesjournal: … (ohne Wirkung)». Vor dem Stichtag und an
Tagen ohne Gruppen mit Aufenthalt liefert die Funktion nichts: dort gilt die Tagesmeldung wie bisher. Gespeicherte
Tagesmeldungen bleiben unangetastet. (Bis 0.65 führte das FMIS dafür eigene Fassungen von JournalGrid, DailyLogEditor und
LaufhofAuswahl und legte die Gruppenwerte beim Laden über die Tagesmeldungen; das ist weg.)

### Herdenfarben (nur FMIS)

Gehört nicht zur AGFF (Entscheid des Betriebs 13.12.2026): Die betroffenen Spiegeldateien führt das FMIS als eigene
Fassung («lokal» in HERKUNFT.json: `components/JournalGrid.tsx`, `pages/JournalGridPage.tsx`, `types.ts`, `db/seed.ts`,
dazu die nur im FMIS vorhandenen `lib/herdenFarben.ts`, `lib/herdenLaufhof.ts` mit Tests). Neuerungen der AGFF an diesen
Dateien zeigt `tools/agff_journal.py holen` als Unterschied zum Nachführen.

Die Farbe einer Herde im Raster steht an der Tiergruppe (`tiere.herd_groups.color`, schema/0006; Schlüssel der Palette in
`agff/lib/herdenFarben.ts`, null = automatisch). Gewählt wird sie im Modul Tiere (Seite Herden, Zeile «Farbe im Raster»,
Stift ✎, «automatisch» oder eine der 8 Farben, ✕/✓); dort steht auch das Kürzel im Farbfeld vor dem Gruppennamen
(`tiere/lib/groupColors.ts` rechnet mit derselben Zuteilung wie das Journal). `abbildung.ts` gibt die Farbe als
`herden.farbe` ins Journal, `persist.ts` schreibt eine im Journal gewählte zurück. `auslaufAussen.ts` liefert
zusätzlich `gruppen` (je massgebliche Gruppe id, Name, Farbe, eigener Wert X/L/0, Anzahl; aus `gruppenAuslauf`), damit
das Raster unter dem Laufhof-Wert Punkte und Unterzeilen je Gruppe zeigt.

### Laufhof-Schema: nur das des Moduls Tiere

AGFF 0.64 brachte ein Laufhof-Schema je Herde (`laufhof_tage`, `laufhof_extra`, `laufhof_erfasst_bis`), eine RAUS-Prüfung
über der Übersicht und die Erinnerung «Laufhof nachtragen» auf Heute. Das FMIS hat dasselbe schon an der Tiergruppe
(`tiere.herd_groups.laufhof_days/extra_days/checked_until`, Auslaufjournal und Startseite). Entscheid: **nicht abbilden,
sondern im Spiegel ausschalten.** Gründe: Die AGFF-Teile schreiben «L» in die Tagesmeldung und «erfasst bis» an die Herde,
das FMIS schreibt Laufhofgänge der Gruppe; ab dem Stichtag wäre der AGFF-Weg wirkungslos, davor eine zweite Quelle. Darum:
die Herden aus dem Modul Tiere tragen kein AGFF-Schema (`abbildung.ts`, Felder leer = rechnet wie ohne Schema), die
RAUS-Prüfung über der Übersicht zeigt nichts (lokal), «Heute» zeigt die Erinnerung des Moduls Tiere (lokal), und
`components/LaufhofSchema.tsx` ist ausgeschlossen.

## Neuerungen holen

```bash
tools/agff_journal.py stand      # neue AGFF-Commits, betroffene Dateien, «lokal» nachzuführen
tools/agff_journal.py holen      # Spiegel auf origin/main (oder: holen <commit>)
tools/agff_journal.py pruefen    # Spiegel unverändert? (vor dem Commit)
```

Das Werkzeug holt die AGFF-Quelle in einen eigenen Klon unter `~/.cache/fmis/agff-app-journal` (Netz zu GitHub nötig).
Noch nicht gepushte AGFF-Commits: `AGFF_JOURNAL_LOKAL=~/git/agff-app-journal tools/agff_journal.py holen <commit>` holt
die Zweige des eigenen Klons (nur lesend) zusätzlich in diesen Zwischenspeicher.
Danach: `tsc -b`, Vitest (die AGFF-Tests laufen im FMIS mit), Seiten im Browser ansehen. Zeigt `holen` Änderungen an
einer «lokal»-Datei, die AGFF-Änderung von Hand in die FMIS-Fassung übernehmen. Braucht eine neue AGFF-Seite eine
ausgeschlossene Datei, bricht `holen` ab: dann die Seite als Einstieg weglassen oder eine FMIS-Fassung unter «lokal»
anlegen. Neue AGFF-Spalten oder -Tabellen brauchen eine FMIS-Migration (wie `schema/0029_agff_journal.sql`) und einen
Eintrag in `abbildung.ts`, sonst gehen sie beim Speichern verloren.

Importe mit Vite-Zusatz (`../daten/…csv?raw`) nimmt das Werkzeug als Datei mit (seit der Lager-Seite: Lüfterliste der
Heubelüftung).

Das Werkzeug ändert beim Kopieren nur zweierlei: den Import von `react-router-dom` (→ `fmis/router`) und Personennamen
in Kommentaren («Wunsch Martin» → «Wunsch des Betriebs»; das FMIS-Repo ist öffentlich). Was dort umgelegt wird, steht
in `UMLEITUNG` in `fmis/router.tsx`. Gibt es eine AGFF-Adresse, die das FMIS anders nennt, gehört sie dorthin.

## Was im FMIS dazukam

| Seite (Menü Wiesenjournal) | aus dem AGFF-Journal |
|---|---|
| **Heute** (`/wiesenjournal/heute`) | Tageskarte: Weide, Schnitt, Düngen, Pflege als Masken; Weide/Auslauf-Automatik; Laufhof auto/L/0 mit Ausnahmen; Herden umziehen, austreiben; «wie gestern», «könnte fällig sein», «in der Nähe»; Regen des Tages und der Woche |
| **Raster plus** (`/wiesenjournal/raster`, unter Mehr und im Ansicht-Umschalter) | Woche/Monat/Saison, Tastatur, Kürzel in der Zelle, Kopieren/Einfügen, Finder mit Sternen und Chips, Kurznamen, Niederschlag-Zeile, Summenspalte |
| **Jahr** | Wochen als Spalten, Jahresband je Parzelle |
| **Steckbrief** (`/wiesenjournal/parzelle/<id>`) | Kennzahlen, Jahresband, Verlauf mit Regen nach jeder Düngung, Masken |
| **Drucken** | Formular im Format des AGFF-Wiesenjournals (A4 quer, nur für diese Seite) |
| **Suchen und Fragen** | letzte Düngung, Güllegaben seit, nicht geschnitten, Weidetage, Regen seit …; CSV |
| **Mehr** | Startansicht, Schnellerfassung, kleine Parzellen, Kurznamen, Links zu Journal, Parzellen, Auswertung, Düngerarten, Lager, Weideleistung |
| **Lager** (`/wiesenjournal/lager`, unter Mehr) | Lagerorte (Heustock, Silo, Ballenlager …) mit Standort, Foto und Grundriss; Bestand aus den eingelagerten Schnitten; Umlagern und Pressen; «leer seit». Seit 12.12.2026 |
| **Weideleistung** (`/wiesenjournal/weideleistung`, unter Mehr) | Saison mit Assistent, Stallration, Futtermittel, Ballenarten, Weidewochen (Milch, Gehalte, Fläche), Entnahme aus dem Lager, übrige Herden, Milchkontrollen, Tierverkäufe, Auswertung, Excel-Import; **Jahresvergleich** (`/wiesenjournal/jahresvergleich`) ab zwei abgeschlossenen Saisons. Seit 21.12.2026 |

### Mit 0.65.0 (11.12.2026) dazugekommen

- **Übersicht/Raster plus:** Laufhof der Tiergruppen über den Erweiterungspunkt (siehe oben), Sprung zur Parzelle, «Weide
  weiter» in der Kürzelleiste, grössere Tippflächen am Handy; Benennungen der AGFF («Übersicht», «Liste») in deren Texten.
- **Tagesdialog:** bei Schnitten (Eingrasen, Silage, Dürrfutter) «Gewicht, TS, Futterwert …» (Gewicht je Einheit oder aus
  einer Ballenart, TS, Fläche, Stadium, Botanik, Futterwerte); bei der Grasaufwuchshöhe Messart, vor/nach dem Beweiden und
  Klicks des Herbometers.
- **Tagesmeldung:** Brix im Gras (je bis 3 Proben morgens und abends).
- **Steckbrief, Jahr, Druck, Fragen:** Anpassungen der AGFF (Steckbrief als eigener Baustein, Weide zusammengefasst, Druck
  mit Tierverkäufen und Musterhinweis, die im FMIS leer bleiben).
- **Nicht im FMIS** (Seiten der AGFF, nicht als Einstieg): Ernte-Seite,
  Heubelüftung/DryWatch (Rückweg `/lager/belueftung`), Profil-Menü, Hilfe, Demo-Ansicht,
  Musterbetriebe, Login-Angebot, Cloud. Die Rechenteile dazu liegen teils im Spiegel (sie hängen an gespiegelten Seiten),
  bleiben aber ohne Daten. Weideleistung und Jahresvergleich sind seit 21.12.2026 dabei (siehe unten), die Karte
  «Weidewoche abschliessen» erscheint mit eingerichteter Weideleistung. Die
  Lager-Seite ist seit 12.12.2026 dabei (siehe unten), «Eingelagert in» im Schnitt-Dialog führt mit «Lagerorte anlegen» dorthin. Die Knöpfe «Qualität schätzen» (Pratum, Futterwert-App) und DryWatch sind aus
  (`__OFFLINE__`), weil diese Apps nicht unter der Adresse des FMIS liegen.

Datenbank (`schema/0029_agff_journal.sql`): Parzellen `favorit`, `immer_zeigen`, `name_import`; Gaben `container_size`,
`incomplete`; Laufhof je Kategorie als Zeichen **X/L/0** statt Häkchen (bisher ✓ → L, sonst automatisch); neue Tabellen
`auslauf_ausnahmen` und `journal_einstellungen`. Dazu `schema/0030_agff_journal_065.sql` (nur neue Spalten): Nutzungen
`messart`, `hoehe_bezug`, `klicks`, `ernte` (JSON-Text), Tagesmeldung `brix` (JSON-Text); die Brücke wandelt JSON beim Laden
und Schreiben (`JSON_SPALTEN` in `abbildung.ts`).

Lager (12.12.2026, gleicher AGFF-Stand d84867c): `pages/LagerPage.tsx` als Einstieg, `schema/0031_agff_lager.sql` (nur neue
Tabellen) mit `lagerorte` (Grundriss `plan` als JSON-Text, Foto als Daten-URL, Standort als GeoJSON-Text) und
`stock_entnahmen` (Umlagern/Pressen; `chargen` und `ballen` als JSON-Text). Beide im Sync mit dem Bereich
`wiesenjournal:nutzung` (wie die Schnitte), in der Anonymisierung Foto geleert. Verfüttern aus dem Lager erfasst die
Weideleistung (seit 21.12.2026, siehe unten).

### Inventur je Lagerort (nur FMIS)

`schema/0033_lager_inventuren.sql`, Sync mit dem Bereich `wiesenjournal:nutzung`, Rechnung in `docs/inventar-export.md`. Der
AGFF-Store kennt die Tabelle nicht. `fmis/LagerMitInventur.tsx` zeigt über der unveränderten `LagerPage` den Bestand mit
Inventur und den Knopf «Inventur»; dafür rechnet `lagerUebersicht` auf einer Sicht des Stores, in der das Datum der Inventur
als `leer_seit` steht. **Die Karten der Lager-Seite selbst, ihre Einzelheiten und der Grundriss rechnen ohne Inventur.** Damit
sie sie einrechnen, braucht der AGFF-Store einen Erweiterungspunkt (wie `auslaufVonAussen`), z. B. «Anfangsbestand von aussen».

Weideleistung (21.12.2026, gleicher AGFF-Stand d84867c): `pages/WeideleistungPage.tsx` und `pages/JahresvergleichPage.tsx`
als Einstiege, `schema/0032_agff_weideleistung.sql` (nur neue Tabellen) mit `futtermittel`, `stallrationen`, `weide_wochen`,
`ballenarten`, `weide_parzellen`, `milchkontrollen`, `tierverkaeufe` (1:1 wie im AGFF-Store; deren JSON-Felder sind dort
schon Text) und `herden_weide`: eigener Bedarf und Anteil Stallfutter der übrigen Herden, je Tiergruppe (id =
`herd_groups.id`), damit das Modul Tiere unberührt bleibt; die Brücke schreibt die Zeile nur bei eigenen Werten und
nur, wenn sie sich ändern. Alles im Sync mit dem Bereich `wiesenjournal:weide` (wie die Koppeln). Milchkontrollen und
Tierverkäufe sind Herdenwerte der Weideleistung, ohne Verbindung zu den Milchkontrollen und Verkäufen der Tiermodule.
`lib/weideImport.test.ts` läuft im FMIS nicht mit (`tests_ohne`): er braucht ein Skript ausserhalb von `src`.
Die Tagesmitteltemperatur holt die Weideleistung wie den Regen von graswachstum.ch; die Zusatzwerte des Jahresvergleichs
gelten nur für den AGFF-Demobetrieb und bleiben im FMIS aus.

Niederschlag: Die Seiten holen Tageswerte für den Standort des Betriebs von graswachstum.ch (MeteoSchweiz, eine Kachel
von rund 40 × 40 km; es geht nur die Kachelnummer hin) und halten sie im Browser (`localStorage`
`wiesenjournal_agff_geraet`). Ein Wert von Hand in der Tagesmeldung geht vor.

## Prüfung auf Rückschritte

Nichts Bestehendes wurde ersetzt; die AGFF-Seiten kommen dazu.

- **Unverändert da:** das bisherige Raster (Neu/Klassisch, Zusammenfassungsspalten, Filter-Chips, Parzellenblatt,
  Saatangaben, geplante Gaben/Gaben-Übersicht), Journal-Liste, Karte (Weidegänge, Färbung, Wiedergabe der GPS-Spuren),
  Parzellen (GELAN-Übernahme, Formelsuche), Auswertung, Düngerarten, Verlauf, Excel-Import, Herden und Auslauf im Modul
  Tiere, GPS-Tracking im Modul Betrieb.
- **Menü:** unten jetzt Heute · Raster · Jahr · Karte · Mehr. Journal, Parzellen und Auswertung sind unter «Mehr»
  (vorher direkt im Menü).
- **Laufhof:** Das bisherige Raster zeigt jetzt das Zeichen (L, X, 0) statt ✓; die Tagesmeldung setzt weiterhin L per
  Häkchen und zeigt ein gesetztes X oder 0 an. Ältere Geräte, die noch true/false senden, scheitern nicht (Spalte Text);
  gelesen wird true als L.
- **Rechnungen:** Nährstoffrechnung (`nutrients.ts`) ist in beiden gleich. Die AGFF-Seiten rechnen Anteile von Teilflächen
  im Browser (`agff/lib/geo.ts`); die FMIS-Auswertung bleibt bei PostGIS.
- **Bewusst anders als in der AGFF-App:**
  - Herden sind die Herdengruppen des Moduls Tiere (keine zweite Herdenführung). Umziehen, Austreiben, «nicht hier»
    schreiben Weide-Aufenthalte (`herd_stays`); der Stall läuft dort weiter und füllt im Journal die Tage ohne Weide.
    «Einstallen mit Laufhof/ohne Auslauf» setzt kein Stall-Merkmal; das kommt vom Stall (Ort) im Modul Tiere
    (Laufhof ständig → L, keiner → 0). Weide an einem Ort ohne Parzelle (Alp) gilt im Journal als «nicht auf dem Betrieb».
  - «Neue Herde» legt eine Herdengruppe im Modul Tiere an (Tierart aus der Kategorie, Anzahl als Bestand ohne Nummern).
  - Geplante Nutzungen und Gaben (Soll) erscheinen auf den AGFF-Seiten nicht; sie bleiben im bisherigen Raster.
  - Fahrten (GPS reduziert) und Unkraut der AGFF-App sind nicht dabei; das FMIS hat dafür Tracking und die Karte.
- **Nicht übernommen:** Anmeldung/Sperre/Passkey, Cloud, Sicherungsdatei, Offline-Kacheln, Parzellen von
  geodienste.ch, Parzellen zeichnen/Liste/Beispielbetrieb, Bearbeiten-Modus «eigene Reihenfolge» (die Sortierung
  «eigene Reihenfolge» nutzt `parcels.sort_order`), AGFF-Auswertung mit Regen (die FMIS-Auswertung bleibt), AGFF-Karte.
  Jede davon lässt sich später als Einstieg in `HERKUNFT.json` aufnehmen.

## Lizenz

Das AGFF-Journal steht unter der EUPL-1.2 (© AGFF). Seit diesem Rückimport steht das ganze FMIS unter der EUPL-1.2
(Entscheid 16.11.2026, Datei `LICENSE` im Repo).
