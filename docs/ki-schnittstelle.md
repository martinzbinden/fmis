# KI-Schnittstelle (MCP) – Plan

Stand 1.12.2026, Entwurf. Noch nichts gebaut. Entscheide des Benutzers stehen unten unter «Offen».

## Ziel

Eine KI (z. B. Claude) kann fmis-Daten **lesen**, mit den Rechten der Person, die sie benutzt, und
**Vorschläge zum Schreiben** einreichen, die in der App erst nach Prüfung und Bestätigung wirken.
Kein zweiter Schreibweg neben der App.

## Ausgangslage (aus dem Code)

- Die Fachlogik für Eingaben liegt im Frontend (z. B. `assignEarTag` in
  `modules/dairy/frontend/src/lib/earTagPending.ts`). Der Server nimmt über `/<modul>/sync/push` fertige
  Zeilen an und prüft Rechte, Korrekturfrist und Importrecht. Ein direkter Schreibzugriff der KI würde diese
  Logik umgehen. Darum: Schreiben nur als Vorschlag über den Einfüge-Import (`core/frontend/src/pasteImport.ts`).
- Auch die Lese-Logik liegt grösstenteils im Frontend (pglite-SQL plus TypeScript: `loadLambs`/`buildLambs`,
  `journal.ts` mit «ersetzt durch», `culling.ts`, `fertility.ts`). Das Postgres-Schema auf dem Server ist
  dasselbe (ein Schema je Modul-Instanz, `search_path=<modul>,public`), einfache Abfragen lassen sich direkt
  übernehmen, die TypeScript-Teile müssen nachgebaut werden.
- Anmeldung heute: Mail-Link oder SSO (Authelia) → JWT (HS256, bis 365 Tage, nicht einzeln widerrufbar).
  Rechte `<modul>:<bereich>:<aktion>` aus `roles.permissions`, bei jeder Anfrage frisch gelesen
  (`core/backend/fmis_core/auth.py`). Es gibt keine persönlichen API-Schlüssel, keine Ratenbegrenzung und kein
  Zugriffsprotokoll.
- Die API ist von aussen erreichbar (Traefik-Router `-api` ohne Authelia, geschützt durch das Bearer-Token,
  nur gelistete Pfade).
- Welche Spalten Personendaten sind, ist vollständig in `tools/deploy/anonym.toml` eingestuft (Test
  `core/backend/fmis_core/test_anonym_regeln.py`).

## Entwurf

### 1. Zugang: persönlicher KI-Schlüssel

- Neue Tabelle `public.api_tokens` (id, user_id, name, token_hash SHA-256, scopes `{lesen, vorschlagen, sql}`,
  created_at, expires_at, last_used_at, revoked_at). Der Schlüssel wird einmal angezeigt, gespeichert wird nur
  der Hash (wie `login_tokens`).
- Anlegen und Widerrufen im Profil («KI-Zugang»). Laufzeit vorgegeben 90 Tage.
- Rechte = Rechte der Rolle der Person (frisch je Anfrage) ∩ Scopes des Schlüssels. Nie mehr als die Person
  selbst. Gesperrte Person → Schlüssel wirkungslos.
- Ratenbegrenzung je Schlüssel (z. B. 60 Aufrufe/Minute) und Protokoll `public.ki_zugriffe` (Zeit, Schlüssel,
  Werkzeug, Anzahl Zeilen, Dauer; keine Inhalte). Im Profil sichtbar: letzte Zugriffe.

### 2. Datenschutz-Grenze in der Datenbank, nicht im Code

- Eigenes Schema `ki` mit Sichten (views) je erlaubter Tabelle, erzeugt aus `anonym.toml`:
  Spalten mit `behalten` und `bereinigen` kommen hinein, `ersetzen:*` und `leeren` nicht; ganz geleerte
  Tabellen (Verlauf, Mail, Benachrichtigungen, Zugänge, Dienstplan-Personen) gar nicht.
- Eigene Datenbank-Rolle `fmis_ki`: nur `SELECT` auf `ki.*`, Lesetransaktion, `statement_timeout`.
  Alle Lese-Werkzeuge laufen über diese Rolle. Was nicht in einer Sicht steht, kann die KI nicht lesen,
  auch bei einem Fehler im Werkzeug.
- Freitext aus `bereinigen`-Spalten geht durch denselben Muster-Filter wie in der Testumgebung
  (Mail, Telefon, IBAN ersetzt).
- Test: Jede Sicht enthält nur erlaubte Spalten; eine neue Spalte ohne Einstufung bricht den Test
  (wie heute bei der Anonymisierung).
- Damit sieht die KI: Tiere, Ohrmarken, Geburten, Gruppen, Journal (ohne «wer»), Milch, Parzellen, Nutzungen,
  Düngung, Maschinen, Arbeiten ohne Kundschaft. Nicht: Personen, Dienstplan, Abwesenheiten, Kundschaft, Mail,
  Benutzer.

### 3. Lese-Werkzeuge (erste Runde)

Je Werkzeug Prüfung des Modulrechts (`<modul>:<bereich>:read`).

| Werkzeug | Inhalt | Logik |
|---|---|---|
| `tiere_suchen` | Text/Ohrmarke/Laufnummer → Treffer je Modul | SQL |
| `tier` | Stammdaten, Gruppe, letzte Geburt, Trächtigkeit, letzte Journaleinträge | SQL + «ersetzt durch» aus `journal.ts` |
| `geburten` | Geburten mit Nachkommen in einem Zeitraum | SQL |
| `offene_ohrmarken` | Lämmer/Kälber ohne Ohrmarke | Nachbau `loadPendingOffspring` |
| `tiergruppen` | Gruppen mit Mitgliedern und Zahlen | SQL |
| `journal` | Behandlungen/Beobachtungen je Tier oder Zeitraum | Nachbau `journal.ts` |
| `parzellen` | Parzellen, Nutzung, Düngung je Jahr | SQL |
| `sql` | Freie Leseabfrage auf `ki.*` (nur Scope `sql`) | Rolle `fmis_ki`, Zeilenlimit |

Später nach Bedarf: Lämmer-Übersicht (`buildLambs`), Fruchtbarkeit, Ausmerzung, Milchwägung.

### 4. Vorschläge (Schreiben mit Bestätigung)

- Werkzeug `vorschlag_einreichen(bereich, quelle, daten)` legt einen Block im Format des Einfüge-Imports in
  `public.ki_vorschlaege` ab (id, user_id, token_id, bereich, quelle, daten jsonb, status offen | übernommen |
  verworfen, Ergebnis, Zeitstempel). Der Server prüft nur Form und Recht des Bereichs.
- Die App zeigt offene Vorschläge am 📥 (Punkt) und lädt sie in «Strukturierte Daten einfügen»: gewohnte
  Prüfung im Gerät (neu / ähnlich / doppelt / Fehler), Bestätigung, `apply` mit der App-Logik, Sync.
  Danach meldet die App Status und Anzahl zurück.
- `quelle` wird gespeichert und im Verlauf sichtbar («KI-Vorschlag #…»), dazu später ein Feld für die Herkunft
  in `data_history`.
- Werkzeug `vorschlag_status(id)`: offen / übernommen (n Zeilen) / verworfen.
- Fehlt für ein Vorhaben ein Bereich, wird er im Repo gebaut (wie `ohrmarken`) – nicht über die Schnittstelle.

### 5. Technik

- MCP-Server im fmis-Backend: Python-Paket `mcp` (FastMCP, Transport «Streamable HTTP»), eingehängt unter
  `/mcp`; neuer Pfad im Traefik-Router `-api`. Eigenes Verzeichnis `core/backend/fmis_core/ki/`.
- Claude Code: `claude mcp add --transport http fmis https://fmis.riedackerhof.ch/mcp --header "Authorization: Bearer <Schlüssel>"`.
- Claude in der App/im Web (Konnektor) verlangt OAuth. Möglich über Authelia als OIDC-Anbieter; später,
  eigener Schritt (bei der Umsetzung gegen die aktuelle MCP-Spezifikation prüfen).
- Zuerst auf dev-fmis (anonymisierte Daten, sobald die gemeinsame Testumgebung steht).

## Etappen

1. Schlüssel, Protokoll, Ratenbegrenzung, Schema `ki` + Rolle `fmis_ki` + Test, 4–5 Lese-Werkzeuge.
2. Eingangskorb mit Anzeige in der App, `vorschlag_einreichen`/`vorschlag_status`.
3. Weitere Werkzeuge nach Bedarf; OAuth für Claude in App/Web.

## Offen (Entscheid Benutzer)

1. Wer bekommt Zugang: zuerst nur Admin, oder auch andere Rollen?
2. Nur Claude Code am Laptop (Schlüssel im Kopf), oder auch Claude am Handy/im Web (OAuth, Etappe 3)?
3. `/mcp` von aussen erreichbar (wie die API, mit Schlüssel und Ratenbegrenzung) oder nur im Heimnetz/VPN?
4. Freie Leseabfrage (`sql`) ja oder nein?
5. Grenze Personendaten wie oben (keine «wer»-Spalten, kein Dienstplan, keine Kundschaft) bestätigen.
