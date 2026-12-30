"""GET /wiesenjournal/reports/inventar?stichtag=JJJJ-MM-TT: Futterlager-Bestand für die Buchhaltung (docs/inventar-export.md).

Nur lesend, ohne Benutzer: eigener Router ohne require_module_enabled (das verlangt eine Anmeldung). Reihenfolge je Anfrage:
  1. FMIS_FIBU_TOKEN leer → 404 (ausgeschaltet).
  2. Adresse des Aufrufers nicht in FMIS_FIBU_NETZE → 403 (Regeln der KI-Schnittstelle, fmis_core/ki/regeln.py).
  3. Kopf «Authorization: Bearer …» stimmt nicht → 401.
  4. Stichtag fehlt oder unlesbar → 400. Modul ausgeschaltet → 403.
"""

import hmac
import logging
import os
import re
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Request, Response
from psycopg.rows import dict_row

from core.backend.fmis_core.auth import _von_traefik
from core.backend.fmis_core.db import get_pool
from core.backend.fmis_core.ki import regeln

from .lager_bestand import ERNTE_TYPEN, inventar

ZONE = ZoneInfo("Europe/Zurich")
TOKEN = os.environ.get("FMIS_FIBU_TOKEN", "").strip()
try:
    NETZE = regeln.netze_lesen(os.environ.get("FMIS_FIBU_NETZE"))
except ValueError:
    logging.getLogger("uvicorn.error").error("Inventar-Export gesperrt: FMIS_FIBU_NETZE ist nicht lesbar")
    NETZE = []

pool = get_pool("wiesenjournal")
router = APIRouter()


def adresse(peer: str, weitergeleitet: list[str], von_traefik: bool) -> str | None:
    """Adresse des Aufrufers. Von Traefik ohne X-Forwarded-For: None statt der Adresse von Traefik selbst, die in einem
    freigegebenen Docker-Netz läge."""
    xff = ",".join(weitergeleitet)
    if von_traefik and not xff:
        return None
    return regeln.client_adresse(peer, xff, von_traefik)


def zugang_pruefen(request: Request) -> None:
    if not TOKEN:
        raise HTTPException(status_code=404, detail="Not Found")
    peer = request.client.host if request.client else ""
    if not regeln.im_netz(adresse(peer, request.headers.getlist("x-forwarded-for"), _von_traefik(peer)), NETZE):
        raise HTTPException(status_code=403, detail="Nur aus dem Heimnetz")
    art, _, wert = request.headers.get("authorization", "").strip().partition(" ")
    if art.lower() != "bearer" or not hmac.compare_digest(wert.strip().encode(), TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Unauthorized", headers={"WWW-Authenticate": 'Bearer realm="fmis-inventar"'})


def stichtag_lesen(text: str | None) -> date:
    if text and re.fullmatch(r"\d{4}-\d{2}-\d{2}", text, re.ASCII):
        try:
            return date.fromisoformat(text)
        except ValueError:
            pass
    raise HTTPException(status_code=400, detail="stichtag=JJJJ-MM-TT fehlt oder ist kein Datum")


async def daten_laden() -> dict[str, list[dict[str, Any]]]:
    async with pool.connection() as conn:
        # ein Stand für alle Tabellen, und die Datenbank selbst verweigert jedes Schreiben
        await conn.execute("set transaction isolation level repeatable read, read only")
        an = await (await conn.execute("select enabled from public.modules where key = 'wiesenjournal'")).fetchone()
        if an is None or not an[0]:
            raise HTTPException(status_code=403, detail="Modul 'wiesenjournal' ist deaktiviert")
        cur = conn.cursor(row_factory=dict_row)

        async def alle(sql: str, werte: tuple = ()) -> list[dict[str, Any]]:
            return await (await cur.execute(sql, werte)).fetchall()

        return {
            "lagerorte": await alle("select id, name, leer_seit, aktiv, sort_order, deleted_at from lagerorte where deleted_at is null"),
            "usage_entries": await alle(
                "select id, entry_date, usage_type, yield_amount, yield_unit, ernte, is_planned, deleted_at from usage_entries "
                "where deleted_at is null and usage_type = any(%s) order by entry_date, id",
                (sorted(ERNTE_TYPEN),),
            ),
            "stock_entnahmen": await alle(
                "select id, bis, tage, futtermittel_id, kg, bezug, ts_pct, lagerort_id, art, chargen, ziel_lagerort_id, deleted_at "
                "from stock_entnahmen where deleted_at is null order by bis, id"
            ),
            "lager_inventuren": await alle(
                "select id, lagerort_id, datum, art, kg_ts, ts_pct, updated_at, deleted_at from lager_inventuren where deleted_at is null"
            ),
            "futtermittel": await alle("select id, ts_pct from futtermittel"),
        }


@router.get("/reports/inventar", include_in_schema=False)
async def inventar_export(request: Request, response: Response, stichtag: str | None = None) -> dict[str, Any]:
    zugang_pruefen(request)
    tag = stichtag_lesen(stichtag)
    positionen, warnungen = inventar(await daten_laden(), tag)
    jetzt = datetime.now(ZONE)
    if tag > jetzt.date():
        warnungen.insert(0, "Der Stichtag liegt in der Zukunft: Bestand nach heutigem Stand der Erfassung.")
    response.headers["Cache-Control"] = "no-store"
    return {
        "quelle": "fmis-wiesenjournal",
        "format": 1,
        "stichtag": tag.isoformat(),
        "erstellt": jetzt.isoformat(timespec="seconds"),
        "positionen": positionen,
        "warnungen": warnungen,
    }
