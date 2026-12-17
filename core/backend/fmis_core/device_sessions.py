"""Gerätefreigabe per QR-Code: ein gemeinsames Gerät befristet ohne eigene Anmeldung benutzen.

Ablauf (wie die «Device Authorization» von OAuth, RFC 8628):
  1. Gerät: POST /auth/device/start → Code (im QR) und Geheimnis (bleibt auf dem Gerät).
  2. Persönliches Gerät (angemeldet) scannt den Code: /auth/device/lookup zeigt, WAS freigegeben wird,
     /auth/device/approve gibt frei.
  3. Gerät fragt mit dem Geheimnis nach (/auth/device/poll) und bekommt sein Token.

Warum das keinen Weg am Portal vorbei öffnet: Ohne eine bestehende Anmeldung entsteht kein Token. Wer den QR-Code
abfotografiert, kann damit nur SEIN Konto auf dieses Gerät geben, nicht das Token holen (dafür braucht es das
Geheimnis). Das Token eines Geräts kann keine weiteren Geräte freigeben (require_personal), hat nie Verwaltungsrechte
(device_policy.device_permissions) und hängt an einer Zeile in device_sessions, die jede Anfrage prüft (auth.require_auth).

Bleibendes Risiko: Jemand schickt einer angemeldeten Person einen fremden Code («bitte scannen»). Dagegen: Code nur
3 Minuten gültig, die Anzeige nennt Gerät, ob es im selben Netz ist und ob es schon bekannt ist, freigegeben wird nur
mit einem Knopfdruck.
"""

import ipaddress
import secrets
import time
import uuid as uuidlib
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import (
    DEVICE_LOGIN_ENABLED,
    JWT_ALGORITHM,
    JWT_SECRET,
    CurrentUser,
    DeviceState,
    _hash_token,
    _von_traefik,
    require_auth,
    require_personal,
)
from .db import get_pool
from .device_policy import (
    CODE_ALPHABET,
    CODE_LENGTH,
    CODE_TTL_S,
    COLLECT_S,
    DEFAULT_IDLE_HOURS,
    IDLE_HOURS,
    MAX_READ_DAYS,
    is_active,
    is_readonly,
    next_active_until,
    normalize_code,
)

router = APIRouter()
pool = get_pool("public")

# Anfragen ohne Anmeldung bremsen: je Anschluss. Dazu eine hohe Obergrenze für alle, bei der die ältesten weichen statt
# neue abzuweisen: Sonst könnten ein paar Fremde das Freigeben für alle sperren.
START_PER_MINUTE = 12
MAX_OPEN_REQUESTS = 2000
_starts: dict[str, list[float]] = {}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _client_ip(request: Request) -> str | None:
    """Adresse des Geräts. X-Forwarded-For zählt nur von Traefik, und dort der letzte Eintrag (den setzt Traefik selbst)."""
    peer = request.client.host if request.client else ""
    if not _von_traefik(peer):
        return None
    last = (request.headers.get("x-forwarded-for") or "").split(",")[-1].strip()
    try:
        return str(ipaddress.ip_address(last))
    except ValueError:
        return None


def _in_lan(ip: str | None) -> bool | None:
    return ipaddress.ip_address(ip).is_private if ip else None


def _same_network(a: str | None, b: str | None) -> bool | None:
    """Beide im Hofnetz oder beide hinter demselben Internetanschluss."""
    if not a or not b:
        return None
    return a == b or bool(_in_lan(a) and _in_lan(b))


def _network(ip: str) -> str:
    """Schlüssel der Bremse: IPv4-Adresse, bei IPv6 das /64 (so viel gehört einem Anschluss)."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    return ip if addr.version == 4 else str(ipaddress.ip_network(f"{ip}/64", strict=False))


def _check_rate(ip: str) -> None:
    ip = _network(ip)
    now = time.monotonic()
    for key in [k for k, v in _starts.items() if not v or now - v[-1] > 60]:
        del _starts[key]
    recent = [t for t in _starts.get(ip, []) if now - t < 60]
    if len(recent) >= START_PER_MINUTE:
        raise HTTPException(status_code=429, detail="Zu viele Anfragen, bitte eine Minute warten")
    _starts[ip] = [*recent, now]


async def _enabled() -> None:
    if not DEVICE_LOGIN_ENABLED:
        raise HTTPException(status_code=404, detail="Gerätefreigabe ist hier ausgeschaltet")


def _clean_name(name: str) -> str:
    return " ".join("".join(ch if ch.isprintable() else " " for ch in name).split())[:40]


# --- Gemeinsames Gerät, noch ohne Anmeldung ------------------------------------------------------


class StartBody(BaseModel):
    device_id: uuidlib.UUID
    device_name: str = Field(default="", max_length=80)
    pending_rows: int = Field(default=0, ge=0, le=100_000)


class StartOut(BaseModel):
    id: str
    secret: str
    code: str
    expires_in: int


@router.post("/auth/device/start", response_model=StartOut, dependencies=[Depends(_enabled)])
async def start(body: StartBody, request: Request) -> StartOut:
    ip = _client_ip(request)
    _check_rate(ip or (request.client.host if request.client else "?"))
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
    secret = secrets.token_urlsafe(32)
    session_id = str(uuidlib.uuid4())
    async with pool.connection() as conn:
        # nie freigegebene Anfragen aufräumen; das Gerät holt alle paar Minuten einen neuen Code
        await conn.execute("delete from device_sessions where approved_at is null and code_expires_at < now() - interval '10 minutes'")
        await conn.execute(
            "delete from device_sessions where approved_at is null and id in "
            "(select id from device_sessions where approved_at is null order by requested_at desc offset %s)",
            (MAX_OPEN_REQUESTS,),
        )
        await conn.execute(
            "insert into device_sessions (id, device_id, device_name, code_hash, secret_hash, code_expires_at, requested_ip, in_lan, user_agent, pending_rows) "
            "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (
                session_id, body.device_id, _clean_name(body.device_name) or "Gerät", _hash_token(code), _hash_token(secret),
                _now() + timedelta(seconds=CODE_TTL_S), ip, _in_lan(ip), (request.headers.get("user-agent") or "")[:200], body.pending_rows,
            ),
        )
        await conn.commit()
    return StartOut(id=session_id, secret=secret, code=code, expires_in=CODE_TTL_S)


class PollBody(BaseModel):
    id: uuidlib.UUID
    secret: str = Field(max_length=200)


class PollOut(BaseModel):
    status: Literal["pending", "approved", "expired"]
    access_token: str | None = None


@router.post("/auth/device/poll", response_model=PollOut, dependencies=[Depends(_enabled)])
async def poll(body: PollBody) -> PollOut:
    async with pool.connection() as conn:
        row = await (
            await conn.execute(
                "select user_id, approved_at, code_expires_at, active_until, ended_at, level, readonly, device_id from device_sessions "
                "where id = %s and secret_hash = %s",
                (body.id, _hash_token(body.secret)),
            )
        ).fetchone()
        now = _now()
        if row is None:
            return PollOut(status="expired")
        user_id, approved_at, code_expires_at, active_until, ended_at, level, readonly, device_id = row
        if approved_at is None:
            return PollOut(status="pending" if now < code_expires_at else "expired")
        if now > approved_at + timedelta(seconds=COLLECT_S) or not is_active(now, approved_at, active_until, ended_at, level, readonly):
            return PollOut(status="expired")
        # Frühere Freigabe desselben Geräts auslaufen lassen: nicht sofort, sonst meldet eine noch laufende Anfrage
        # mit dem alten Token (401) das Gerät gleich wieder ab
        await conn.execute(
            "update device_sessions set ended_at = now() + interval '2 minutes', ended_by = 'neue Freigabe' "
            "where device_id = %s and id <> %s and approved_at is not null and ended_at is null",
            (device_id, body.id),
        )
        await conn.commit()
    # exp deckt die längste mögliche Dauer (Lesen); was wirklich gilt, steht in device_sessions
    claims = {"sub": str(user_id), "dev": str(body.id), "exp": approved_at + timedelta(days=MAX_READ_DAYS)}
    return PollOut(status="approved", access_token=jwt.encode(claims, JWT_SECRET, algorithm=JWT_ALGORITHM))


# --- Persönliches Gerät: ansehen und freigeben ---------------------------------------------------


class CodeBody(BaseModel):
    code: str = Field(max_length=40)


class LookupOut(BaseModel):
    device_name: str
    # Gerät und freigebendes Handy im selben Netz? null = nicht feststellbar
    same_network: bool | None
    user_agent: str | None
    pending_rows: int
    expires_at: datetime
    # zuletzt freigegeben (null = dieses Gerät wurde noch nie freigegeben)
    known_since: datetime | None
    last_approved_at: datetime | None
    last_approved_by: str | None
    # Vorschlag: wie beim letzten Mal durch dieselbe Person
    level: str
    idle_hours: int


UNKNOWN_CODE = "Code unbekannt oder abgelaufen. Auf dem Gerät erscheint alle paar Minuten ein neuer."


@router.post("/auth/device/lookup", response_model=LookupOut, dependencies=[Depends(_enabled)])
async def lookup(body: CodeBody, request: Request, user: CurrentUser = Depends(require_personal)) -> LookupOut:
    code = normalize_code(body.code)
    async with pool.connection() as conn:
        row = await (
            await conn.execute(
                "select device_id, device_name, requested_ip, user_agent, pending_rows, code_expires_at from device_sessions "
                "where code_hash = %s and approved_at is null and code_expires_at > now()",
                (_hash_token(code),),
            )
        ).fetchone()
        if not code or row is None:
            raise HTTPException(status_code=404, detail=UNKNOWN_CODE)
        before = await (
            await conn.execute(
                "select min(s.approved_at) over (), s.approved_at, u.email from device_sessions s join users u on u.id = s.user_id "
                "where s.device_id = %s and s.approved_at is not null order by s.approved_at desc limit 1",
                (row[0],),
            )
        ).fetchone()
        mine = await (
            await conn.execute(
                "select level, idle_hours from device_sessions where device_id = %s and user_id = %s and approved_at is not null "
                "order by approved_at desc limit 1",
                (row[0], user.id),
            )
        ).fetchone()
    return LookupOut(
        device_name=row[1], same_network=_same_network(row[2], _client_ip(request)), user_agent=row[3], pending_rows=row[4], expires_at=row[5],
        known_since=before[0] if before else None, last_approved_at=before[1] if before else None, last_approved_by=before[2] if before else None,
        level=mine[0] if mine else "alles", idle_hours=mine[1] if mine and mine[1] in IDLE_HOURS else DEFAULT_IDLE_HOURS,
    )


class ApproveBody(CodeBody):
    level: Literal["alles", "alltag", "lesen"] = "alles"
    idle_hours: Literal[1, 6, 12] = 6


class ApproveOut(BaseModel):
    id: str
    device_name: str
    active_until: datetime


@router.post("/auth/device/approve", response_model=ApproveOut, dependencies=[Depends(_enabled)])
async def approve(body: ApproveBody, user: CurrentUser = Depends(require_personal)) -> ApproveOut:
    code = normalize_code(body.code)
    now = _now()
    until = next_active_until(now, now, body.idle_hours, body.level, False)
    async with pool.connection() as conn:
        # ein einziger Befehl: zweimal freigeben (zwei Personen gleichzeitig) geht nicht
        row = await (
            await conn.execute(
                "update device_sessions set user_id = %s, approved_at = %s, level = %s, idle_hours = %s, active_until = %s, last_active_at = %s "
                "where code_hash = %s and approved_at is null and code_expires_at > %s returning id, device_name",
                (user.id, now, body.level, body.idle_hours, until, now, _hash_token(code), now),
            )
        ).fetchone()
        await conn.commit()
    if not code or row is None:
        raise HTTPException(status_code=404, detail=UNKNOWN_CODE)
    return ApproveOut(id=str(row[0]), device_name=row[1], active_until=until)


class DeviceOut(BaseModel):
    id: str
    device_name: str
    email: str
    level: str
    readonly: bool
    approved_at: datetime
    active_until: datetime
    last_active_at: datetime | None
    in_lan: bool | None


ADMIN = "core:users:manage"


@router.get("/auth/devices", response_model=list[DeviceOut])
async def list_devices(user: CurrentUser = Depends(require_personal)) -> list[DeviceOut]:
    """Laufende Freigaben: die eigenen, mit Benutzerverwaltung alle."""
    async with pool.connection() as conn:
        rows = await (
            await conn.execute(
                "select s.id, s.device_name, u.email, s.level, s.readonly, s.approved_at, s.active_until, s.last_active_at, s.in_lan, s.ended_at "
                "from device_sessions s join users u on u.id = s.user_id "
                "where s.ended_at is null and s.active_until > now() and (s.user_id = %s or %s) order by s.approved_at desc",
                (user.id, ADMIN in user.permissions),
            )
        ).fetchall()
    now = _now()
    return [
        DeviceOut(
            id=str(r[0]), device_name=r[1], email=r[2], level=r[3], readonly=is_readonly(r[3], r[4]), approved_at=r[5],
            active_until=r[6], last_active_at=r[7], in_lan=r[8],
        )
        for r in rows
        if is_active(now, r[5], r[6], r[9], r[3], r[4])
    ]


@router.post("/auth/devices/{session_id}/end")
async def end_device(session_id: uuidlib.UUID, user: CurrentUser = Depends(require_personal)) -> dict[str, bool]:
    """Freigabe von ferne beenden (eigene, mit Benutzerverwaltung jede). Wirkt bei der nächsten Anfrage des Geräts."""
    async with pool.connection() as conn:
        res = await conn.execute(
            "update device_sessions set ended_at = now(), ended_by = %s where id = %s and approved_at is not null and (ended_at is null or ended_at > now()) and (user_id = %s or %s)",
            (user.email, session_id, user.id, ADMIN in user.permissions),
        )
        await conn.commit()
    if res.rowcount == 0:
        raise HTTPException(status_code=404, detail="Diese Freigabe gibt es nicht mehr")
    return {"ok": True}


# --- Freigegebenes Gerät -------------------------------------------------------------------------


async def require_device(user: CurrentUser = Depends(require_auth)) -> CurrentUser:
    if user.device is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät läuft mit einer persönlichen Anmeldung")
    return user


async def _prolong(user: CurrentUser, readonly: bool) -> DeviceState:
    dev = user.device
    assert dev is not None
    now = _now()
    until = next_active_until(now, dev.approved_at, dev.idle_hours, dev.level, readonly)
    async with pool.connection() as conn:
        # readonly geht nur in eine Richtung: zurück zum Schreiben braucht es einen neuen Scan
        row = await (
            await conn.execute(
                "update device_sessions set active_until = %s, last_active_at = %s, readonly = readonly or %s "
                "where id = %s and ended_at is null and active_until > %s returning level, readonly",
                (until, now, readonly, dev.id, now),
            )
        ).fetchone()
        await conn.commit()
    if row is None:
        raise HTTPException(status_code=409, detail="Diese Freigabe ist beendet oder durch eine neue ersetzt")
    return dev.model_copy(update={"active_until": until, "readonly": is_readonly(row[0], row[1])})


@router.post("/auth/device/touch", response_model=DeviceState)
async def touch(user: CurrentUser = Depends(require_device)) -> DeviceState:
    """Bedienung melden (die App höchstens alle paar Minuten): verschiebt das Ende um idle_hours, bis zur festen Grenze."""
    return await _prolong(user, bool(user.device and user.device.readonly))


@router.post("/auth/device/extend", response_model=DeviceState)
async def extend(user: CurrentUser = Depends(require_device)) -> DeviceState:
    """Am Gerät verlängern: ab jetzt nur noch lesen, dafür bis MAX_READ_DAYS nach dem Scan."""
    return await _prolong(user, True)


@router.post("/auth/device/end")
async def end_self(user: CurrentUser = Depends(require_device)) -> dict[str, Any]:
    async with pool.connection() as conn:
        await conn.execute("update device_sessions set ended_at = now(), ended_by = 'Gerät' where id = %s and ended_at is null", (user.device.id,))
        await conn.commit()
    return {"ok": True}
