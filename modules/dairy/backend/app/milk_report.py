"""Milchmeldung ohne Anmeldung: Prüfung der Eingaben und Drosselung (rein, ohne Datenbank und FastAPI; test_milk_report.py).

Die Seite prüft dasselbe schon im Browser (frontend/src/lib/milkReport.ts); was hier steht, gilt.
"""

from __future__ import annotations

import hmac
import time
import uuid
from collections import deque
from datetime import date, datetime, timedelta
from datetime import time as clock
from decimal import Decimal, InvalidOperation
from typing import Any, Callable
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("Europe/Zurich")
MAX_MILK_KG = Decimal(3000)
# ohne Anmeldung; in der App bis 200 kg (schema/0044)
MAX_PUBLIC_WITHDRAWAL_KG = Decimal(10)
PURPOSES = ("verkauf", "haushalt", "aufzucht")
BACK_DAYS = 2
NAME_MIN, NAME_MAX = 2, 60
NOTES_MAX = 500
CENT = Decimal("0.01")


class ReportError(ValueError):
    """Eingabe ungültig; der Text geht an die meldende Person."""


def clean_name(value: Any) -> str:
    """Eine Zeile, ohne Steuer- und unsichtbare Zeichen."""
    if not isinstance(value, str):
        raise ReportError("Name angeben")
    name = " ".join("".join(ch if ch.isprintable() else " " for ch in value).split())
    if not NAME_MIN <= len(name) <= NAME_MAX:
        raise ReportError(f"Name mit {NAME_MIN} bis {NAME_MAX} Zeichen angeben")
    return name


def clean_notes(value: Any) -> str | None:
    """Mehrzeilig: Zeilenumbrüche bleiben, übrige Steuerzeichen fallen weg."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ReportError("Notiz ungültig")
    text = value.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
    text = "".join(ch for ch in text if ch == "\n" or ch.isprintable()).strip()
    if len(text) > NOTES_MAX:
        raise ReportError(f"Notiz höchstens {NOTES_MAX} Zeichen")
    return text or None


def _kg(value: Any, label: str, maximum: Decimal, zero_ok: bool = False) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)) or len(str(value)) > 20:
        raise ReportError(f"{label}: Zahl angeben")
    try:
        kg = Decimal(str(value).strip().replace(",", "."))
    except InvalidOperation:
        raise ReportError(f"{label}: Zahl angeben") from None
    if not kg.is_finite():
        raise ReportError(f"{label}: Zahl angeben")
    if kg <= maximum and kg >= 0:
        kg = kg.quantize(CENT)
        if kg > 0 or zero_ok:
            return kg
    raise ReportError(f"{label}: {'0' if zero_ok else 'über 0'} bis {maximum} kg")


def parse_report(raw: Any, now: datetime) -> dict[str, Any]:
    """Geprüfte Spalten für milk_tank_events aus der Anfrage. Unbekannte Felder werden nicht übernommen."""
    if not isinstance(raw, dict):
        raise ReportError("Angaben prüfen")
    local = now.astimezone(ZONE)
    today = local.date()
    try:
        day = date.fromisoformat(raw["date"])
    except (KeyError, TypeError, ValueError):
        raise ReportError("Datum prüfen") from None
    if not today - timedelta(days=BACK_DAYS) <= day <= today:
        raise ReportError(f"Datum: nur heute oder die letzten {BACK_DAYS} Tage")
    row: dict[str, Any] = {
        "event_date": day,
        # nachgemeldet ohne Uhrzeit: Mittag des gemeldeten Tages (Reihenfolge gegenüber einer Tankleerung)
        "occurred_at": now if day == today else datetime.combine(day, clock(12), ZONE),
        "total_kg": None, "tank_kg": None, "withdrawn_kg": None, "purpose": None,
        "reporter_name": clean_name(raw.get("name")),
        "notes": clean_notes(raw.get("notes")),
    }
    kind = raw.get("kind")
    if kind == "gemolken":
        row["total_kg"] = _kg(raw.get("total_kg"), "Milch gesamt", MAX_MILK_KG)
        row["tank_kg"] = _kg(raw.get("tank_kg"), "Milch in Tank", MAX_MILK_KG, zero_ok=True)
        if row["tank_kg"] > row["total_kg"]:
            raise ReportError("Milch in Tank ist mehr als Milch gesamt")
    elif kind == "bezug":
        row["withdrawn_kg"] = _kg(raw.get("withdrawn_kg"), "Bezug", MAX_PUBLIC_WITHDRAWAL_KG)
        if raw.get("purpose") not in PURPOSES:
            raise ReportError("Zweck wählen")
        row["purpose"] = raw["purpose"]
    else:
        # auch 'leerung': die gibt es nur mit Anmeldung
        raise ReportError("Angaben prüfen")
    row["kind"] = kind
    return row


def report_id(raw: Any) -> uuid.UUID:
    """Kennung vom Gerät: dieselbe Meldung nach einem Netzunterbruch nochmals gesendet zählt nur einmal."""
    try:
        return uuid.UUID(raw["id"])
    except (KeyError, TypeError, ValueError, AttributeError):
        return uuid.uuid4()


def token_ok(enabled: bool | None, stored: str | None, given: str) -> bool:
    if not enabled or not stored:
        return False
    return hmac.compare_digest(stored.encode(), given.encode("utf-8", "replace"))


class Throttle:
    """Höchstens `limit` je Schlüssel im gleitenden Fenster. Nur im Speicher dieses Prozesses."""

    MAX_KEYS = 5000

    def __init__(self, limit: int, window_s: float, now: Callable[[], float] = time.monotonic) -> None:
        self.limit, self.window_s, self.now = limit, window_s, now
        self._hits: dict[str, deque[float]] = {}

    def full(self, key: str) -> bool:
        hits = self._hits.get(key)
        while hits and self.now() - hits[0] >= self.window_s:
            hits.popleft()
        return hits is not None and len(hits) >= self.limit

    def hit(self, key: str) -> None:
        t = self.now()
        if key not in self._hits and len(self._hits) >= self.MAX_KEYS:
            self._hits = {k: v for k, v in self._hits.items() if v and t - v[-1] < self.window_s}
            while len(self._hits) >= self.MAX_KEYS:
                del self._hits[next(iter(self._hits))]
        self._hits.setdefault(key, deque()).append(t)
