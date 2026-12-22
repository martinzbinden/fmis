"""Zentrale Leser-Funktion für Erfassungsformulare: `GET /core/reader/scan`
streamt (SSE) jede gelesene Ohrmarke, solange der Browser zuhört — es wird
nichts geschrieben, das Formular entscheidet selbst, was mit einer Lesung
passiert (Gegenstück im Frontend: core/frontend/src/tagReader.ts).
Dazu kurze Abrufe aus dem Speicher des Geräts, ebenfalls ohne zu schreiben (reader_groups.py):
`GET /core/reader/recent`, `GET /core/reader/groups`, `POST /core/reader/groups/tags`.

Welcher Leser? Es gibt nur ein physisches Gerät; die Adresse steht je
Modul-Instanz in `reader_settings`. Hat das Modul der Seite eine eigene
Zeile, gilt deren Umschalter (der Admin kann den Leser für eine Instanz
bewusst ausschalten). Module ohne Leser-Einstellung (z.B. tiere) nehmen den
ersten aktivierten Leser.

Die Milchwägung (modules/dairy/backend/app/reader.py) hält das Gerät über
dieselbe Sperre (acquire_reader) — während einer Wägung meldet der Scan
«belegt»."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from .agrident import ReaderBusyError, ReaderConnection, ReaderError, acquire_reader, reader_tag_candidates
from .auth import CurrentUser, require_auth
from .db import get_pool
from .reader_groups import GROUPS_MAX, read_group_tags, read_groups, read_recent, wanted_ids

router = APIRouter(prefix="/core")

pool = get_pool("public")

BUSY_TEXT = "Lesegerät ist belegt (Milchwägung oder anderes Gerät) — dort zuerst trennen"


async def resolve_reader(module: str) -> tuple[str, str, int] | None:
    """(module_key der Einstellung, host, port) oder None, wenn kein Leser verfügbar ist."""
    async with pool.connection() as conn:
        own = await (
            await conn.execute("select enabled, host, port from reader_settings where module_key = %s", (module,))
        ).fetchone()
        if own is not None:
            return (module, own[1], own[2]) if own[0] else None
        row = await (
            await conn.execute("select module_key, host, port from reader_settings where enabled order by module_key limit 1")
        ).fetchone()
    return (row[0], row[1], row[2]) if row else None


def _can_write(user: CurrentUser) -> bool:
    return any(p.endswith(":write") for p in user.permissions)


def scan_response(host: str, port: int, lookup: Callable[[str], Awaitable[dict]]) -> StreamingResponse:
    """SSE-Antwort: {ready} sobald der Leser antwortet, je Lesung lookup(long_tag),
    {error} bei Problemen, {closed} am Ende. Schliesst der Browser die Verbindung,
    wird das Gerät sofort freigegeben."""

    def sse(payload: dict) -> str:
        return f"data: {json.dumps(payload)}\n\n"

    async def stream():
        queue: asyncio.Queue = asyncio.Queue()

        async def pump() -> None:
            try:
                async with acquire_reader(host, port, keepalive=True) as conn:
                    try:
                        await conn.send_command("XGMEMINFO", timeout=5.0)
                    except ReaderError as exc:
                        await queue.put({"error": f"Der Leser antwortet nicht ({exc}) — AgriLink-/WLAN-Modus am Gerät prüfen"})
                        return
                    await queue.put({"ready": True})
                    async for long_tag in conn.live_reads():
                        await queue.put(await lookup(long_tag))
            except asyncio.CancelledError:
                raise
            except ReaderBusyError:
                await queue.put({"error": BUSY_TEXT})
            except (ReaderError, OSError) as exc:
                await queue.put({"error": str(exc)})
            except Exception as exc:  # noqa: BLE001
                await queue.put({"error": f"Unerwarteter Fehler: {exc}"})
            await queue.put({"closed": True})

        task = asyncio.create_task(pump())
        try:
            while True:
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=20)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"  # Heartbeat gegen Proxy-Timeouts
                    continue
                yield sse(item)
                if "closed" in item:
                    return
        finally:
            task.cancel()  # Browser weg: Leser freigeben

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/reader/status")
async def status(module: str = Query(...), user: CurrentUser = Depends(require_auth)) -> dict:
    resolved = await resolve_reader(module)
    return {"enabled": resolved is not None and _can_write(user), "reader_module": resolved[0] if resolved else None}


async def _reader_for(module: str, user: CurrentUser) -> tuple[str, int]:
    if not _can_write(user):
        raise HTTPException(status_code=403, detail="Keine Schreibberechtigung")
    resolved = await resolve_reader(module)
    if resolved is None:
        raise HTTPException(status_code=403, detail="Kein Lesegerät aktiviert (Verwaltung → Module)")
    return resolved[1], resolved[2]


@asynccontextmanager
async def _short_connection(module: str, user: CurrentUser) -> AsyncIterator[ReaderConnection]:
    """Gerät für einen kurzen Abruf. Fehler: 409 (belegt), 502 (nicht erreichbar oder keine Antwort)."""
    host, port = await _reader_for(module, user)
    try:
        async with acquire_reader(host, port) as conn:
            yield conn
    except ReaderBusyError as exc:
        raise HTTPException(status_code=409, detail=BUSY_TEXT) from exc
    except (ReaderError, OSError) as exc:
        raise HTTPException(status_code=502, detail=f"Leser nicht erreichbar oder antwortet nicht ({exc})") from exc


@router.get("/reader/scan")
async def scan(module: str = Query(...), user: CurrentUser = Depends(require_auth)) -> StreamingResponse:
    host, port = await _reader_for(module, user)

    async def lookup(long_tag: str) -> dict:
        candidate, core = reader_tag_candidates(long_tag)
        return {"tag": long_tag, "ear_tag": candidate, "core": core}

    return scan_response(host, port, lookup)


@router.get("/reader/recent")
async def recent(module: str = Query(...), user: CurrentUser = Depends(require_auth)) -> dict:
    """«Neuste lesen»: die letzten Lesungen der letzten Gruppe, in einer Verbindung. {group, tags: [{tag, ear_tag}]}"""
    async with _short_connection(module, user) as conn:
        return await read_recent(conn)


@router.get("/reader/groups")
async def groups(module: str = Query(...), user: CurrentUser = Depends(require_auth)) -> dict:
    """Gruppen im Speicher des Geräts, in Gerätereihenfolge (die letzte ist die neueste)."""
    async with _short_connection(module, user) as conn:
        return {"groups": await read_groups(conn)}


class GroupTagsBody(BaseModel):
    group_ids: list[str]


@router.post("/reader/groups/tags")
async def group_tags(body: GroupTagsBody, module: str = Query(...), user: CurrentUser = Depends(require_auth)) -> dict:
    """«Gruppe lesen»: alle Lesungen der gewählten Gruppen. {groups: [{group_id, name, tags: [{tag, ear_tag}]}], missing}"""
    wanted = wanted_ids(body.group_ids)
    if not wanted:
        raise HTTPException(status_code=400, detail="Keine Gruppe gewählt")
    if len(wanted) > GROUPS_MAX:
        raise HTTPException(status_code=400, detail=f"Höchstens {GROUPS_MAX} Gruppen auf einmal")
    async with _short_connection(module, user) as conn:
        return await read_group_tags(conn, wanted)
