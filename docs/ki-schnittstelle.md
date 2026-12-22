# KI-Schnittstelle (MCP)

Stand 19.12.2026: Etappe 1 gebaut (nur lesen). Code in `core/backend/fmis_core/ki/`, Oberfläche im Profil
(`core/frontend/src/KiZugang.tsx`).

## Entscheide des Benutzers (19.12.2026)

1. Zugang nur für Admins (Recht `core:users:manage`, wie die übrige Verwaltung).
2. Nur am Laptop (Claude Code, Gemini CLI): persönlicher Bearer-Schlüssel, kein OAuth.
3. `/mcp` nur aus dem Heimnetz.
4. Freie Leseabfrage per SQL: ja.
5. Kein Personendatenfilter (kein Schema `ki`, keine Sichten aus `anonym.toml`). Trotzdem: technisch nur lesend,
   Anmelde-Geheimnisse und Zugänge sind nicht lesbar (Sperrliste unten).

## Was gebaut ist

| Teil | Wo |
|---|---|
| Schlüssel `public.api_tokens` (nur SHA-256), Protokoll `public.ki_zugriffe` | `schema/0020_ki_zugang.sql` |
| Schlüssel anlegen/auflisten/widerrufen, letzte 20 Zugriffe: `/core/ki-zugang` (Admin, persönliche Anmeldung, nicht vom freigegebenen Gerät) | `ki/verwaltung.py` |
| Eingang `/mcp`: Schalter `KI_MCP`, Heimnetz `KI_NETZE`, Schlüssel frisch je Anfrage, 60 Anfragen/Minute je Schlüssel | `ki/zugang.py` |
| MCP-Server (Paket `mcp` 2.4.0, `MCPServer`, Streamable HTTP, zustandslos, JSON-Antworten) | `ki/werkzeuge.py` |
| Datenbank-Rolle `fmis_ki`: eigene Verbindung je Aufruf, Transaktion READ ONLY, Rechte beim Start neu gesetzt und geprüft | `ki/datenbank.py` |
| Regeln ohne Datenbank (Netz, Schlüssel, Bremse, Limit, Sperrliste) mit Tests | `ki/regeln.py`, `test_ki_regeln.py`, `test_ki_sperrliste.py` |
| Traefik-Router `-mcp` (Heimnetz) und `-mcp-sperre` (sonst 403) | `docker-compose.yml` |

Werkzeuge: `uebersicht` (Module, Schemata, Tabellen mit Zeilenzahl, Regeln), `tabelle(schema, tabelle)` (Spalten,
Schlüssel, 3 Beispielzeilen), `sql(abfrage, limit?)` (eine Anweisung, Vorgabe 200 Zeilen, höchstens 2000, 5 s),
`tiere_suchen(text, modul?)` (Milchschafe/Milchkühe nach Ohrmarke, Laufnummer, Name). Alle über `fmis_ki`.

Ein KI-Schlüssel gilt nur für `/mcp` (die übrige API nimmt nur JWTs der App), ein JWT gilt nicht für `/mcp`.

### Heimnetz, zwei Schichten

- Traefik: Router `-mcp` mit `ClientIP(KI_NETZ)` (Vorgabe `192.168.0.0/24`), Priorität 40; alles andere auf `/mcp`
  fängt `-mcp-sperre` (Priorität 30, `ipallowlist` nur `127.0.0.1/32` → 403). Kein Authelia auf `/mcp`.
- Backend: Adresse des Aufrufers (von Traefik: rechtester Eintrag in `X-Forwarded-For`, sonst die Gegenstelle) muss in
  `KI_NETZE` liegen (Vorgabe `192.168.0.0/24,127.0.0.0/8,::1/128`), sonst 403.
- Stand 19.12.2026 auf dem Server geprüft: Traefik v3 ist der äusserste Proxy (kein weiterer davor) und sieht im
  Zugriffsprotokoll echte Adressen aus dem Heimnetz und von aussen. Käme je ein Proxy davor, sähen beide Schichten
  dessen Adresse – dann neu prüfen. Gegenprobe von aussen: `curl -i https://<host>/mcp` über Mobilnetz muss 403 geben.

### Sperrliste (fmis_ki hat darauf kein Recht)

`public.api_tokens`, `public.ki_zugriffe`, `public.login_tokens`, `public.device_sessions`, `public.mail_link`,
`public.user_links`, `betrieb.duty_feed_tokens`, `betrieb.shop_link`, `dairy.milk_public_link`,
`dairy_schafe.milk_public_link`. Dazu jede Sicht, die aus einer davon liest.
`public.users` enthält keinen Passwort-Hash und bleibt lesbar. Push-Abos gibt es nicht. `test_ki_sperrliste` bricht,
sobald eine Spalte mit verdächtigem Namen (token, secret, passwort, hash, key, credential, auth, endpoint …) in einer
lesbaren Tabelle steht und nicht in `regeln.HARMLOS(_SPALTEN)` begründet ist.

### Rolle fmis_ki

Beim Start nach den Migrationen (idempotent, eine Transaktion): LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE,
NOINHERIT, keine Mitgliedschaften, `default_transaction_read_only=on`, `statement_timeout=5s`. Passwort aus
`JWT_SECRET` abgeleitet (HMAC-SHA256), als SCRAM-Hash gesetzt, nirgends gespeichert. Rechte: USAGE auf public und
die Modul-Schemata, SELECT auf deren Tabellen und Sichten, Sperrliste entzogen; TEMPORARY auf der Datenbank für PUBLIC
entzogen. Danach Selbstprüfung (keine Schreibrechte, kein CREATE, keine Sequenzen, Sperrliste nicht lesbar); schlägt
sie fehl, wird die Rolle NOLOGIN und `/mcp` antwortet 503. Ohne Superuser-Recht der App bleibt die Schnittstelle aus.

### Sicherung und Kopie Prod → Test

Ein Dump enthielte `GRANT … TO fmis_ki` und bräche beim Einspielen dort ab, wo die Rolle fehlt.
`tools/deploy/fmis-deploy.sh` macht darum beide `pg_dump` (Kopie für die Testumgebung, Sicherung vor der Freigabe)
mit `--no-privileges`; die Rechte setzt das Backend beim Start neu. Nach dem Einspielen in die Testumgebung werden
`api_tokens` und `ki_zugriffe` geleert (Prod-Schlüssel gelten dort nicht). Die gemeinsame Testumgebung
(Repo riedackerhof-dev-umgebung) leert beide Tabellen laut `anonym.toml`; ob ihr Werkzeug Rechte mitkopiert, ist dort
zu prüfen.

## Einrichten am Laptop

Profil → «KI-Zugang» → Name und Laufzeit (Vorgabe 90 Tage, höchstens 365) → «Neuer Schlüssel». Der Schlüssel wird
genau einmal angezeigt, mit fertigen Zeilen zum Kopieren:

    claude mcp add --transport http fmis https://fmis.riedackerhof.ch/mcp --header "Authorization: Bearer <Schlüssel>"
    gemini mcp add --transport http --header "Authorization: Bearer <Schlüssel>" fmis https://fmis.riedackerhof.ch/mcp

oder in `~/.gemini/settings.json`:

    { "mcpServers": { "fmis": { "httpUrl": "https://fmis.riedackerhof.ch/mcp",
                                "headers": { "Authorization": "Bearer <Schlüssel>" } } } }

(Form nach der Doku von Gemini CLI, `docs/tools/mcp-server.md`; mit Gemini CLI selbst noch nicht ausprobiert.)

Lokale Testinstanz: `tools/testinstanz.sh` setzt `KI_NETZ`/`KI_NETZE` auf das Docker-Netz `172.16.0.0/12`,
weil dort jede Anfrage über den lokalen Traefik kommt. Adresse `https://fmis-test.riedackerhof.localhost/mcp`.

## Offen

- Etappe 2: Vorschläge zum Schreiben (Eingangskorb `ki_vorschlaege`, Prüfung in «Strukturierte Daten einfügen»).
- Etappe 3: OAuth (Authelia als OIDC) für Claude in App/Web; weitere Werkzeuge (Lämmer, Journal mit «ersetzt durch»).
- Ratenbremse nur im Speicher je Prozess (heute ein uvicorn-Prozess); mit mehreren Workern gälte sie je Worker.
- Eine einzelne sehr grosse Zelle (z.B. `repeat('x', 500000000)`) lädt das Backend ganz in den Speicher, bevor das
  Grössenlimit greift. Nur Admins aus dem Heimnetz; bei Bedarf später begrenzen.
