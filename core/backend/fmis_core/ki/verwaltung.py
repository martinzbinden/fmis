"""KI-Zugang im Profil: Schlüssel anlegen, auflisten, widerrufen, letzte Zugriffe (docs/ki-schnittstelle.md).

Nur Admins (regeln.ADMIN_RECHT, mit frischer Portal-Prüfung wie die übrige Verwaltung) und nur mit persönlicher
Anmeldung: nicht von einem per QR-Code freigegebenen Gerät (auth.ensure_personal). Ein KI-Schlüssel kommt hier nie
durch (auth.require_auth nimmt nur JWTs der App). Jede Person sieht und widerruft nur ihre eigenen Schlüssel.
Der Schlüssel steht genau einmal in einer Antwort (beim Anlegen, mit Cache-Control: no-store).
"""

from __future__ import annotations

import uuid as uuidlib
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from ..auth import CurrentUser, ensure_personal, require_permission
from ..db import get_pool
from . import datenbank, regeln, zugang

router = APIRouter()
pool = get_pool("public")


async def _admin_persoenlich(user: CurrentUser = Depends(require_permission(regeln.ADMIN_RECHT))) -> CurrentUser:
    ensure_personal(user)
    return user


class NeuerSchluessel(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    tage: int = Field(default=regeln.LAUFZEIT_VORGABE_TAGE, ge=1, le=regeln.LAUFZEIT_MAX_TAGE)


def _name(text: str) -> str:
    return " ".join("".join(ch if ch.isprintable() else " " for ch in text).split())[:60]


def _zeit(wert: datetime | None) -> str | None:
    return wert.isoformat() if wert else None


@router.get("/core/ki-zugang")
async def uebersicht(response: Response, user: CurrentUser = Depends(_admin_persoenlich)) -> dict[str, Any]:
    response.headers["Cache-Control"] = "no-store"
    async with pool.connection() as conn:
        schluessel = await (
            await conn.execute(
                "select id, name, created_at, expires_at, last_used_at, revoked_at from api_tokens "
                "where user_id = %s order by created_at desc limit 50",
                (user.id,),
            )
        ).fetchall()
        zugriffe = await (
            await conn.execute(
                """
                select z.zeit, t.name, z.werkzeug, z.zeilen, z.dauer_ms, z.ok, z.fehler, z.abfrage
                from ki_zugriffe z join api_tokens t on t.id = z.token_id
                where t.user_id = %s order by z.zeit desc limit 20
                """,
                (user.id,),
            )
        ).fetchall()
    jetzt = datetime.now(timezone.utc)
    return {
        "aktiv": zugang.KI_MCP and datenbank.bereit(),
        "grund": None if datenbank.bereit() else ("ausgeschaltet (KI_MCP)" if not zugang.KI_MCP else "Datenbank-Rolle nicht eingerichtet"),
        "max_tage": regeln.LAUFZEIT_MAX_TAGE,
        "vorgabe_tage": regeln.LAUFZEIT_VORGABE_TAGE,
        "schluessel": [
            {
                "id": str(r[0]),
                "name": r[1],
                "angelegt": _zeit(r[2]),
                "ablauf": _zeit(r[3]),
                "zuletzt": _zeit(r[4]),
                "widerrufen": _zeit(r[5]),
                "gilt": r[5] is None and r[3] > jetzt,
            }
            for r in schluessel
        ],
        "zugriffe": [
            {
                "zeit": _zeit(r[0]),
                "schluessel": r[1],
                "werkzeug": r[2],
                "zeilen": r[3],
                "dauer_ms": r[4],
                "ok": r[5],
                "fehler": r[6],
                "abfrage": r[7],
            }
            for r in zugriffe
        ],
    }


@router.post("/core/ki-zugang")
async def anlegen(body: NeuerSchluessel, response: Response, user: CurrentUser = Depends(_admin_persoenlich)) -> dict[str, Any]:
    response.headers["Cache-Control"] = "no-store"
    name = _name(body.name)
    if not name:
        raise HTTPException(status_code=422, detail="Name fehlt.")
    tage = regeln.laufzeit_tage(body.tage)
    schluessel = regeln.neuer_schluessel()
    jetzt = datetime.now(timezone.utc)
    neu_id = str(uuidlib.uuid4())
    async with pool.connection() as conn:
        aktiv = await (
            await conn.execute(
                "select count(*) from api_tokens where user_id = %s and revoked_at is null and expires_at > now()",
                (user.id,),
            )
        ).fetchone()
        if aktiv and aktiv[0] >= regeln.MAX_AKTIVE_SCHLUESSEL:
            raise HTTPException(status_code=422, detail=f"Höchstens {regeln.MAX_AKTIVE_SCHLUESSEL} gültige Schlüssel; zuerst einen widerrufen.")
        await conn.execute(
            "insert into api_tokens (id, user_id, name, token_hash, created_at, expires_at) values (%s, %s, %s, %s, %s, %s)",
            (neu_id, user.id, name, regeln.schluessel_hash(schluessel), jetzt, jetzt + timedelta(days=tage)),
        )
        await conn.commit()
    return {
        "id": neu_id,
        "name": name,
        "angelegt": _zeit(jetzt),
        "ablauf": _zeit(jetzt + timedelta(days=tage)),
        # nur hier, nur dieses eine Mal
        "schluessel": schluessel,
    }


@router.post("/core/ki-zugang/{schluessel_id}/widerrufen")
async def widerrufen(schluessel_id: str, user: CurrentUser = Depends(_admin_persoenlich)) -> dict[str, Any]:
    try:
        uuidlib.UUID(schluessel_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Unbekannter Schlüssel") from exc
    async with pool.connection() as conn:
        res = await conn.execute(
            "update api_tokens set revoked_at = now() where id = %s and user_id = %s and revoked_at is null",
            (schluessel_id, user.id),
        )
        await conn.commit()
    if res.rowcount == 0:
        raise HTTPException(status_code=404, detail="Unbekannter oder schon widerrufener Schlüssel")
    return {"widerrufen": res.rowcount}
