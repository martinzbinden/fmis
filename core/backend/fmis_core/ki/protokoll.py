"""Protokoll der KI-Zugriffe (public.ki_zugriffe): je Werkzeug-Aufruf eine Zeile, ohne Ergebnisse.

Läuft über die Hauptverbindung (fmis_ki darf die Tabelle weder lesen noch schreiben). Zeilen älter als 90 Tage
werden beim Start und danach höchstens einmal je Stunde beim Schreiben gelöscht.
"""

from __future__ import annotations

import logging
import time

from ..db import get_pool
from . import regeln

log = logging.getLogger("uvicorn.error")
_aufgeraeumt = {"zuletzt": 0.0}


async def aufraeumen() -> None:
    async with get_pool("public").connection() as conn:
        await conn.execute(
            "delete from ki_zugriffe where zeit < now() - make_interval(days => %s)", (regeln.PROTOKOLL_TAGE,)
        )
        await conn.commit()
    _aufgeraeumt["zuletzt"] = time.monotonic()


async def schreiben(eintrag: regeln.Werkzeugaufruf) -> None:
    """Fehler beim Protokollieren brechen den Aufruf nicht ab, werden aber geloggt."""
    try:
        async with get_pool("public").connection() as conn:
            await conn.execute(
                "insert into ki_zugriffe (token_id, werkzeug, zeilen, dauer_ms, ok, fehler, abfrage) "
                "values (%s, %s, %s, %s, %s, %s, %s)",
                (
                    eintrag.schluessel_id,
                    eintrag.werkzeug,
                    eintrag.zeilen,
                    eintrag.dauer_ms,
                    eintrag.ok,
                    regeln.kuerzen(eintrag.fehler, 500),
                    regeln.kuerzen(eintrag.abfrage, regeln.PROTOKOLL_ABFRAGE_ZEICHEN),
                ),
            )
            await conn.commit()
        if time.monotonic() - _aufgeraeumt["zuletzt"] > 3600:
            await aufraeumen()
    except Exception as exc:  # noqa: BLE001
        log.warning("KI-Schnittstelle: Protokoll nicht geschrieben (%s)", type(exc).__name__)
