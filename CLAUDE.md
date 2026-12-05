# Hinweise für Claude Code

- **Das Repo ist öffentlich.** Nie Geheimnisse, Personendaten oder echte Betriebsdaten committen, auch nicht in Tests: keine echten Ohrmarken, Namen, Beträge, IBAN. Testwerte erfinden.
- **Commit-Prüfung:** `tools/git-hooks/pruefung.py` läuft bei jedem Commit und Push (siehe `tools/README.md`). Nicht mit `--no-verify` umgehen, gefundene Werte nicht ins Gespräch holen. Nach neuem Klon `git config core.hooksPath tools/git-hooks`. Dateien einzeln mit `git add <datei>` vormerken.
- **Server:** Änderungen nur über einen Commit in diesem Repo, nie direkt im Arbeitsverzeichnis auf dem Server. Push auf `main` landet automatisch auf der Testumgebung fmis.dev.riedackerhof.ch (alter Name dev-fmis, mit frischen Prod-Daten); Prod nur über die Freigabe eines Admins (Verwaltung → Freigabe oder `fmis-deploy.sh freigeben`), nie `git pull` in `/opt/stacks/fmis`. Siehe `tools/deploy/README.md`.
- **Der Kalender-Link** (`modules/betrieb/backend/app/duty_feed.py`) ist auch die Schnittstelle zur Zeit-App (Repo zeitlohn): Was sie liest, steht im Modulkopf und in `test_duty_feed.py`.
- **Sichtprüfung im Browser:** lokale Testinstanz `tools/testinstanz.sh` → `https://fmis-test.riedackerhof.localhost` (Testdaten, Testpasswort in `.env.test`). Nicht die Testumgebung auf dem Server dafür benutzen, solange dort echte Daten liegen.
