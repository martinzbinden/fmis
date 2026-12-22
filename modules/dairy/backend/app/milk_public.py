"""Milchmeldung ohne Anmeldung über einen geheimen Link (QR-Code beim Melkstand), und dessen Verwaltung.

- Öffentlich: nur POST /<instanz>/sync/milch/public/{token}. Es gibt keinen Leseweg ohne Anmeldung; die Antwort enthält
  nur die eigenen Eingaben, nie Tankinhalt oder andere Meldungen.
- Falscher Link, ausgeschaltete Meldung und ausgeschaltetes Modul geben alle dasselbe 404 wie eine Adresse, die es
  nicht gibt. Darum wird die Eingabe erst NACH dem Token gelesen und von Hand geprüft (FastAPI antwortete sonst bei
  ungültigen Feldern schon vorher mit 422).
- Pfad unter /sync/, damit die Traefik-Regel `/<instanz>/sync` in docker-compose.yml ihn ohne Änderung abdeckt.
- Das Token gehört in keine Log-Ausgabe.
"""

from __future__ import annotations

import json
import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from core.backend.fmis_core.auth import CurrentUser, require_permission
from core.backend.fmis_core.db import get_pool
from core.backend.fmis_core.device_sessions import _client_ip, _network
from .milk_report import ReportError, Throttle, parse_report, report_id, token_ok

ADMIN = "core:modules:manage"
MAX_BODY = 8192
HOUR, DAY = 3600, 86_400
PER_IP_HOUR = 30
PER_LINK_HOUR = 30
PER_LINK_DAY = 100
TOO_MANY = "Zu viele Meldungen, bitte später nochmals versuchen"


class LinkOut(BaseModel):
    enabled: bool
    path: str | None = None


class LinkBody(BaseModel):
    enabled: bool


async def _body(request: Request) -> Any:
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BODY:
            raise HTTPException(status_code=413, detail="Angaben prüfen")
    try:
        return json.loads(data)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=422, detail="Angaben prüfen") from None


def build_public_router(key: str) -> APIRouter:
    """Ohne Anmeldung (in backend/app/main.py bewusst ohne require_module_enabled eingebunden, das prüft _open)."""
    pool = get_pool(key)
    router = APIRouter()
    by_ip = Throttle(PER_IP_HOUR, HOUR)
    by_link_hour = Throttle(PER_LINK_HOUR, HOUR)
    by_link_day = Throttle(PER_LINK_DAY, DAY)

    async def _open(conn: Any, token: str) -> bool:
        row = await (
            await conn.execute(
                "select l.enabled, l.token from milk_public_link l join public.modules m on m.key = %s and m.enabled",
                (key,),
            )
        ).fetchone()
        return row is not None and token_ok(row[0], row[1], token)

    @router.post("/sync/milch/public/{token}")
    async def report(token: str, request: Request) -> dict[str, Any]:
        # jeder Versuch zählt je Anschluss, auch mit falschem Link
        ip = _network(_client_ip(request) or (request.client.host if request.client else "?"))
        if by_ip.full(ip):
            raise HTTPException(status_code=429, detail=TOO_MANY)
        by_ip.hit(ip)
        async with pool.connection() as conn:
            if not await _open(conn, token):
                raise HTTPException(status_code=404)
        raw = await _body(request)
        now = datetime.now(timezone.utc)
        try:
            row = parse_report(raw, now)
        except ReportError as e:
            raise HTTPException(status_code=422, detail=str(e)) from None
        # ohne await dazwischen: gleichzeitige Anfragen kommen nicht gemeinsam durch
        if by_link_hour.full(key) or by_link_day.full(key):
            raise HTTPException(status_code=429, detail=TOO_MANY)
        by_link_hour.hit(key)
        by_link_day.hit(key)
        await _store(report_id(raw), row, now)
        return {
            "status": "gespeichert",
            "kind": row["kind"],
            "date": row["event_date"].isoformat(),
            **{k: float(row[k]) for k in ("total_kg", "tank_kg", "withdrawn_kg") if row[k] is not None},
            "purpose": row["purpose"],
            "name": row["reporter_name"],
            "notes": row["notes"],
        }

    async def _store(row_id: uuid.UUID, row: dict[str, Any], now: datetime) -> None:
        async with pool.connection() as conn:
            inserted = await (
                await conn.execute(
                    "insert into milk_tank_events (id, event_date, occurred_at, kind, total_kg, tank_kg, withdrawn_kg, purpose, "
                    "reporter_name, reporter_email, source, notes, created_at, updated_at) "
                    "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, null, 'public', %s, %s, %s) on conflict (id) do nothing returning id",
                    (
                        row_id, row["event_date"], row["occurred_at"], row["kind"], row["total_kg"], row["tank_kg"],
                        row["withdrawn_kg"], row["purpose"], row["reporter_name"], row["notes"], now, now,
                    ),
                )
            ).fetchone()
            if inserted:
                # Verlauf wie bei den übrigen Schreibvorgängen des Servers (reader.py _history)
                await conn.execute(
                    "insert into data_history (id, table_name, row_id, action, changed_by, changed_at, snapshot, updated_at) "
                    "select gen_random_uuid(), 'milk_tank_events', t.id, 'insert', %s, now(), to_jsonb(t)::text, now() "
                    "from milk_tank_events t where t.id = %s",
                    (f"ohne Anmeldung ({row['reporter_name']})", row_id),
                )
            await conn.commit()

    return router


def build_link_router(key: str) -> APIRouter:
    """Link anzeigen, ein-/ausschalten, erneuern: nur Admins mit frischer Portal-Prüfung (wie die Modul-Einstellungen)."""
    pool = get_pool(key)
    router = APIRouter()

    def _out(row: Any) -> LinkOut:
        return LinkOut(enabled=row[0], path=f"/milchmeldung/{key}/{row[1]}") if row else LinkOut(enabled=False)

    async def _save(sql: str, params: tuple) -> LinkOut:
        async with pool.connection() as conn:
            row = await (await conn.execute(sql, params)).fetchone()
            await conn.commit()
        return _out(row)

    @router.get("/sync/milch/link", response_model=LinkOut)
    async def get_link(user: CurrentUser = Depends(require_permission(ADMIN))) -> LinkOut:
        async with pool.connection() as conn:
            row = await (await conn.execute("select enabled, token from milk_public_link")).fetchone()
        return _out(row)

    @router.put("/sync/milch/link", response_model=LinkOut)
    async def set_enabled(body: LinkBody, user: CurrentUser = Depends(require_permission(ADMIN))) -> LinkOut:
        # der erste Aufruf legt den Link an, danach bleibt das Token
        return await _save(
            "insert into milk_public_link (enabled, token, changed_by) values (%s, %s, %s) "
            "on conflict (id) do update set enabled = excluded.enabled, changed_by = excluded.changed_by, changed_at = now() "
            "returning enabled, token",
            (body.enabled, secrets.token_urlsafe(24), user.email),
        )

    @router.post("/sync/milch/link/renew", response_model=LinkOut)
    async def renew(user: CurrentUser = Depends(require_permission(ADMIN))) -> LinkOut:
        return await _save(
            "insert into milk_public_link (enabled, token, changed_by) values (false, %s, %s) "
            "on conflict (id) do update set token = excluded.token, changed_by = excluded.changed_by, changed_at = now() "
            "returning enabled, token",
            (secrets.token_urlsafe(24), user.email),
        )

    return router
