"""Regeln der Gerätefreigabe per QR-Code (ohne Datenbank und FastAPI, damit lokal testbar).

Ein freigegebenes Gerät bekommt nie mehr als die freigebende Person hat, und keine Rechte der Verwaltung (core:*, ausser
Korrekturen). Was einen persönlichen Zugang, eine Einstellung oder viele Daten auf einmal betrifft, aber an einem gewöhnlichen
Modulrecht hängt, sperrt der Endpunkt selbst (auth.require_personal): neue solche Endpunkte dort eintragen. Es ist
geteilt: Wer es in die Hand nimmt, arbeitet im Namen dieser Person. Darum Fristen:
  - ohne Bedienung endet die Freigabe nach `idle_hours` (Vorgabe 6),
  - Schreiben höchstens MAX_WRITE_HOURS nach dem Scan (ein Arbeitstag),
  - am Gerät verlängert gilt nur noch Lesen, höchstens MAX_READ_DAYS nach dem Scan.
Hintergrund-Abgleich zählt nicht als Bedienung, nur Berührungen (POST /auth/device/touch).
"""

from datetime import datetime, timedelta

LEVELS = ("alles", "alltag", "lesen")
IDLE_HOURS = (1, 6, 12)
DEFAULT_IDLE_HOURS = 6
MAX_WRITE_HOURS = 16
MAX_READ_DAYS = 7
CODE_TTL_S = 180
# Das Token darf in dieser Zeit nach der Freigabe nochmals abgeholt werden (Antwort im schwachen WLAN verloren)
COLLECT_S = 120
# ohne 0/O, 1/I/L: lässt sich auch abtippen
CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CODE_LENGTH = 8

KORREKTUR = "core:korrektur:write"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# POST, das nur rechnet und nichts speichert: auch auf einem Nur-Lesen-Gerät
READING_POSTS = frozenset({"/wiesenjournal/fertilization/resolve-extent", "/wiesenjournal/fertilization/coverage"})


def normalize_code(text: str) -> str:
    """Code aus Eingabe oder QR-Inhalt: Grossbuchstaben, ohne Leerzeichen und Striche. Passt er nicht: ''."""
    code = "".join(ch for ch in text.upper() if ch not in " -\t\n")
    return code if len(code) == CODE_LENGTH and all(ch in CODE_ALPHABET for ch in code) else ""


def is_readonly(level: str | None, readonly: bool) -> bool:
    # unbekannte Stufe: im Zweifel nur lesen
    return readonly or level not in ("alles", "alltag")


def device_permissions(own: set[str], everyday: set[str], level: str | None, readonly: bool) -> set[str]:
    """Rechte des Geräts: Teilmenge der Rechte der Person. `everyday` = Rechte der Rolle «Mitarbeit» (Stufe «alltag»)."""
    allowed = {p for p in own if not p.startswith("core:") or p == KORREKTUR}
    if level == "alltag":
        allowed &= everyday
    if is_readonly(level, readonly):
        allowed = {p for p in allowed if p.endswith(":read")}
    return allowed


def hard_limit(approved_at: datetime, level: str | None, readonly: bool) -> datetime:
    """Spätestes Ende ab dem Scan, auch bei dauernder Bedienung."""
    return approved_at + (timedelta(days=MAX_READ_DAYS) if is_readonly(level, readonly) else timedelta(hours=MAX_WRITE_HOURS))


def next_active_until(now: datetime, approved_at: datetime, idle_hours: int | None, level: str | None, readonly: bool) -> datetime:
    """Ende der Freigabe nach einer Bedienung zum Zeitpunkt `now`."""
    return min(now + timedelta(hours=idle_hours or DEFAULT_IDLE_HOURS), hard_limit(approved_at, level, readonly))


def is_active(now: datetime, approved_at: datetime | None, active_until: datetime | None, ended_at: datetime | None, level: str | None, readonly: bool) -> bool:
    """`ended_at` darf kurz in der Zukunft liegen: abgelöst durch eine neue Freigabe desselben Geräts."""
    if approved_at is None or active_until is None or (ended_at is not None and now >= ended_at):
        return False
    return now < active_until and now < hard_limit(approved_at, level, readonly)


def blocks_request(method: str, path: str, level: str | None, readonly: bool) -> bool:
    """Nur-Lesen-Gerät: jede schreibende Anfrage als Ganzes abweisen.

    Wichtig für den Abgleich: Käme der Push bis zur Zeilenprüfung, würde er jede Zeile mit «fehlendes Recht, verwerfen»
    quittieren, und ungesendete Eingaben wären weg. So bleiben sie auf dem Gerät bis zur nächsten Freigabe."""
    if not is_readonly(level, readonly) or method.upper() in SAFE_METHODS:
        return False
    return path not in READING_POSTS and not path.startswith("/auth/device/")
