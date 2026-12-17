import hashlib
import os
import secrets
import socket
import time
import uuid as uuidlib
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr

from .db import get_pool
from .device_policy import blocks_request, device_permissions, is_active, is_readonly
from .email import send_magic_link
from .session_claims import portal_fresh, session_claims

JWT_SECRET = os.environ.get("JWT_SECRET", "dev-secret-change-in-production")
JWT_ALGORITHM = "HS256"
SESSION_TTL_DAYS = int(os.environ.get("SESSION_TTL_DAYS", "420"))
# Ab diesem Alter (Tage) blendet die App «Anmeldung erneuern» ein (Claim renew_at).
SESSION_RENEW_AFTER_DAYS = int(os.environ.get("SESSION_RENEW_AFTER_DAYS", "365"))
# Der Login-Link selbst ist persistent (kann z.B. als Homescreen-Shortcut
# gespeichert und beliebig oft geklickt werden), nicht nur ein kurzlebiger
# Einmal-Code — verwendet dieselbe Gültigkeitsdauer wie die Session.
MAGIC_LINK_TTL_DAYS = SESSION_TTL_DAYS
INITIAL_ADMIN_EMAIL = os.environ.get("INITIAL_ADMIN_EMAIL", "").strip().lower()
PUBLIC_URL = os.environ.get("PUBLIC_URL", "http://localhost:5173").rstrip("/")
ADMIN_ROLE_ID = "00000000-0000-0000-0000-000000000001"
# Rolle «Mitarbeit» (schema/0011): ihre Rechte begrenzen freigegebene Geräte der Stufe «alltag»
EVERYDAY_ROLE_ID = "00000000-0000-0000-0000-000000000004"
# Gerätefreigabe per QR-Code (device_sessions.py); "false" schaltet sie aus, auch für laufende Freigaben
DEVICE_LOGIN_ENABLED = os.environ.get("DEVICE_LOGIN_ENABLED", "true").strip().lower() != "false"
# Nur für Test-/Entwicklungsumgebungen: wenn gesetzt, kann man sich per
# Passwort direkt als INITIAL_ADMIN_EMAIL einloggen, ohne Magic-Link/E-Mail.
# In Produktion NIE setzen — leer/unset deaktiviert diesen Weg komplett.
TEST_LOGIN_PASSWORD = os.environ.get("TEST_LOGIN_PASSWORD", "").strip()
# Domains, deren Adressen sich selbst einen Login-Link schicken lassen duerfen,
# ohne vorher in "users" zu stehen (z.B. "riedackerhof.ch"). Alle uebrigen
# Adressen bekommen nur dann einen Link, wenn sie bereits erfasst sind —
# freigeschaltet werden sie so oder so erst durch einen Admin.
LOGIN_DOMAINS = {
    d.strip().lower().lstrip("@")
    for d in os.environ.get("LOGIN_DOMAINS", "").split(",")
    if d.strip()
}
# Anmeldung über das vorgelagerte Portal (Authelia ForwardAuth): Traefik setzt
# dann den Kopf Remote-Email, und /auth/sso tauscht ihn gegen ein fmis-Token.
#
# NUR einschalten, wo genau dieser Pfad auch hinter der ForwardAuth-Middleware
# liegt — siehe Router "fmis-sso" in docker-compose.yml. Der API-Router läuft
# bewusst ohne ForwardAuth; käme /auth/sso dort an, könnte jeder den Kopf
# selbst mitschicken und sich ein Token für eine fremde Adresse ausstellen.
SSO_ENABLED = os.environ.get("SSO_ENABLED", "").strip().lower() == "true"
SSO_EMAIL_HEADER = os.environ.get("SSO_EMAIL_HEADER", "Remote-Email").strip()
# Der Kopf zaehlt nur, wenn die Anfrage von Traefik kommt. Der Backend-Container steht im selben Docker-Netz wie
# alle anderen Dienste; ohne diese Pruefung konnte jeder von dort ein 365-Tage-Token fuer eine beliebige Adresse
# (auch einen Admin) holen (geprueft 2026-10-18: Kopf wurde geglaubt). Name aus Compose, alle 60 s neu aufgeloest.
SSO_TRAEFIK_HOST = os.environ.get("SSO_TRAEFIK_HOST", "traefik").strip()
# Gruppen des Portal-Nutzers (kommagetrennt), ebenfalls von Authelia über Traefik.
SSO_GROUPS_HEADER = os.environ.get("SSO_GROUPS_HEADER", "Remote-Groups").strip()
# Frist der Portal-Prüfung für die VERWALTUNG (Benutzer, Rollen, Module, Mail, Freigabe —
# PORTAL_FRESH_PERMISSIONS): Solche Anfragen brauchen ein Token, dessen letzte Portal-Prüfung
# (Claim sso_at, gesetzt von /auth/sso) höchstens so alt ist. Die App prüft im Hintergrund alle
# 6 Stunden und erneuert das Token, solange eine Portal-Sitzung besteht. 0 = keine Frist.
#
# Seit 2026-12-05 gilt die Frist NICHT mehr für die alltäglichen Funktionen (Entscheid Betreiber:
# Dauertoken, kein tägliches Portal): Dort trägt das Token bis exp (SESSION_TTL_DAYS). Wer im
# Portal gesperrt oder aus der Gruppe genommen wird, verliert die Verwaltung nach dieser Frist,
# den Rest aber erst, wenn die App das Portal wieder erreicht (403 von /auth/sso meldet ab) oder
# ein Admin das Konto in FMIS sperrt (wirkt sofort, require_auth liest den Status bei jeder Anfrage).
SSO_MAX_AGE_HOURS = int(os.environ.get("SSO_MAX_AGE_HOURS", "24"))
PORTAL_FRESH_PERMISSIONS = frozenset({"core:users:manage", "core:modules:manage"})
# Die App erkennt daran «im Portal bestätigen» (statt «keine Berechtigung»)
PORTAL_REQUIRED_HEADERS = {"X-Fmis-Portal": "required"}
_traefik = {"ips": set(), "bis": 0.0}


def _von_traefik(ip: str) -> bool:
    jetzt = time.time()
    if jetzt > _traefik["bis"]:
        try:
            _traefik["ips"] = {ai[4][0] for ai in socket.getaddrinfo(SSO_TRAEFIK_HOST, None)}
        except OSError:
            pass  # alte Liste behalten
        _traefik["bis"] = jetzt + 60
    return ip in _traefik["ips"]

router = APIRouter()
bearer_scheme = HTTPBearer()

pool = get_pool("public")


class RequestLinkBody(BaseModel):
    email: EmailStr


class VerifyBody(BaseModel):
    token: str


class PasswordLoginBody(BaseModel):
    password: str


class VerifyResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class AuthConfigResponse(BaseModel):
    password_login: bool
    sso: bool
    # Frist der Portal-Prüfung für die Verwaltung in Stunden (0 = keine); nur mit sso von Belang
    sso_max_age_hours: int = 0
    # Gerätefreigabe per QR-Code (device_sessions.py)
    device_login: bool = False


class DeviceState(BaseModel):
    """Stand der Gerätefreigabe, unter der das Token läuft (device_sessions.py)."""

    id: str
    name: str
    level: str
    readonly: bool
    idle_hours: int
    approved_at: datetime
    active_until: datetime


class MeResponse(BaseModel):
    email: str
    role: str | None
    permissions: list[str]
    # nur auf einem per QR-Code freigegebenen Gerät
    device: DeviceState | None = None


@dataclass
class CurrentUser:
    id: str
    email: str
    role: str | None
    permissions: set[str]
    # Letzte Portal-Prüfung des Tokens innerhalb SSO_MAX_AGE_HOURS (ohne Portal immer True)
    portal_fresh: bool = True
    # gesetzt, wenn die Anfrage von einem per QR-Code freigegebenen Gerät kommt (Rechte sind dann schon gekürzt)
    device: DeviceState | None = None


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _issue_session_jwt(user_id: str, sso: bool = False) -> str:
    claims = session_claims(user_id, datetime.now(timezone.utc), SESSION_TTL_DAYS, SESSION_RENEW_AFTER_DAYS, sso)
    return jwt.encode(claims, JWT_SECRET, algorithm=JWT_ALGORITHM)


def parse_groups(header: str | None) -> list[str]:
    """Gruppen aus dem Kopf Remote-Groups (kommagetrennt), ohne Leere/Doppelte."""
    seen: dict[str, None] = {}
    for part in (header or "").split(","):
        name = part.strip()
        if name and name.lower() not in {k.lower() for k in seen}:
            seen[name] = None
    return list(seen)


async def _role_for_groups(conn, groups: list[str]) -> str | None:
    """Rolle zu den Portal-Gruppen. Passen mehrere, gilt die mit den meisten Rechten."""
    if not groups:
        return None
    row = await (
        await conn.execute(
            """
            select m.role_id from sso_group_roles m join roles r on r.id = m.role_id
            where lower(m.group_name) = any(%s)
            order by coalesce(cardinality(r.permissions), 0) desc, r.name
            limit 1
            """,
            ([g.lower() for g in groups],),
        )
    ).fetchone()
    return str(row[0]) if row else None


# Immer dieselbe Antwort, unabhängig davon ob die Adresse neu/bekannt/gesperrt
# oder gar nicht zugelassen ist — verhindert, dass sich per Login-Formular
# Nutzerkonten aufzählen lassen.
LINK_REQUESTED_MESSAGE = {
    "message": "Falls die Adresse bekannt ist, wurde ein Login-Link verschickt."
}


async def _find_or_create_user(conn, email: str) -> str | None:
    """Nutzer-ID zu einer Adresse. Ist sie unbekannt, wird sie nur dann
    angelegt, wenn ihre Domain in LOGIN_DOMAINS steht (oder es die
    Bootstrap-Admin-Adresse ist) — sonst None, ohne jede Spur in der
    Benutzerliste. Freigeschaltet wird eine neue Zeile so oder so erst durch
    einen Admin (status 'pending')."""
    row = await (
        await conn.execute("select id from users where email = %s", (email,))
    ).fetchone()
    if row:
        return row[0]

    domain = email.rpartition("@")[2]
    if domain not in LOGIN_DOMAINS and email != INITIAL_ADMIN_EMAIL:
        return None

    user_id = str(uuidlib.uuid4())
    is_bootstrap_admin = bool(INITIAL_ADMIN_EMAIL) and email == INITIAL_ADMIN_EMAIL
    await conn.execute(
        "insert into users (id, email, role_id, status) values (%s, %s, %s, %s)",
        (
            user_id,
            email,
            ADMIN_ROLE_ID if is_bootstrap_admin else None,
            "active" if is_bootstrap_admin else "pending",
        ),
    )
    return user_id


@router.post("/auth/request-link")
async def request_link(body: RequestLinkBody) -> dict[str, str]:
    email = body.email.lower().strip()
    async with pool.connection() as conn:
        user_id = await _find_or_create_user(conn, email)
        if user_id is None:
            # Unbekannte Adresse ausserhalb der eigenen Domain: kein Link und
            # kein Eintrag — sonst könnte sich jeder im Internet in die
            # Benutzerliste schreiben. Die Antwort bleibt trotzdem dieselbe.
            return LINK_REQUESTED_MESSAGE

        # Ältere Links für diesen Nutzer invalidieren ("used_at" = durch einen
        # neueren Link ersetzt, nicht "angeklickt") — es soll immer nur der
        # zuletzt angeforderte Link gültig sein.
        await conn.execute(
            "update login_tokens set used_at = now() where user_id = %s and used_at is null",
            (user_id,),
        )

        token = secrets.token_urlsafe(32)
        expires_at = datetime.now(timezone.utc) + timedelta(days=MAGIC_LINK_TTL_DAYS)
        await conn.execute(
            "insert into login_tokens (id, user_id, token_hash, expires_at) values (%s, %s, %s, %s)",
            (str(uuidlib.uuid4()), user_id, _hash_token(token), expires_at),
        )
        await conn.commit()

    link = f"{PUBLIC_URL}/verify?token={token}"
    await send_magic_link(email, link)
    return LINK_REQUESTED_MESSAGE


@router.post("/auth/verify", response_model=VerifyResponse)
async def verify(body: VerifyBody) -> VerifyResponse:
    """Der Link ist persistent und NICHT einmalig — er darf beliebig oft
    (z.B. als gespeichertes Lesezeichen) verwendet werden, bis er abläuft
    (MAGIC_LINK_TTL_DAYS) oder durch einen neu angeforderten Link ersetzt wird
    (used_at wird dann in request_link() gesetzt, nicht hier)."""
    token_hash = _hash_token(body.token)
    async with pool.connection() as conn:
        row = await (
            await conn.execute(
                "select user_id, expires_at from login_tokens "
                "where token_hash = %s and used_at is null",
                (token_hash,),
            )
        ).fetchone()

        if row is None:
            raise HTTPException(
                status_code=401,
                detail="Link ist ungültig oder wurde durch einen neueren Link ersetzt",
            )

        user_id, expires_at = row
        if expires_at < datetime.now(timezone.utc):
            raise HTTPException(status_code=401, detail="Link ist abgelaufen, bitte neu anfordern")

        user_row = await (
            await conn.execute("select status from users where id = %s", (user_id,))
        ).fetchone()
        await conn.execute("update users set last_login_at = now() where id = %s", (user_id,))
        await conn.commit()

    if user_row is None or user_row[0] != "active":
        raise HTTPException(
            status_code=403, detail="Konto wartet auf Freischaltung durch einen Admin"
        )

    return VerifyResponse(access_token=_issue_session_jwt(user_id))


@router.get("/auth/config", response_model=AuthConfigResponse)
async def auth_config() -> AuthConfigResponse:
    """Was das Login-Formular anbieten darf. Der Passwort-Login existiert nur
    in Test-/Entwicklungsumgebungen (TEST_LOGIN_PASSWORD gesetzt), SSO nur
    hinter einem Portal; wo es den Weg nicht gibt, soll die Oberfläche ihn gar
    nicht erst anzeigen. Verrät nichts Vertrauliches — nur, welche Wege offen
    sind."""
    return AuthConfigResponse(
        password_login=bool(TEST_LOGIN_PASSWORD),
        sso=SSO_ENABLED,
        sso_max_age_hours=SSO_MAX_AGE_HOURS if SSO_ENABLED else 0,
        device_login=DEVICE_LOGIN_ENABLED,
    )


@router.get("/auth/portal")
async def portal_entry() -> RedirectResponse:
    """Weg zurück ins Portal für eine App, die schon im Browser-Cache liegt.

    Die installierte PWA holt ihre Hülle aus dem Service-Worker-Cache — die
    Navigation geht gar nicht erst ins Netz, und Authelia bekommt sie nie zu
    sehen. Ohne Portal-Sitzung hat /auth/sso dann nichts zu übernehmen, und der
    Anwender landet auf dem E-Mail-Formular, statt einfach angemeldet zu sein.

    Dieser Pfad liegt hinter derselben ForwardAuth und steht in der
    navigateFallbackDenylist des Service-Workers (siehe vite.config.ts), wird
    also wirklich aus dem Netz geholt: Authelia leitet auf die Anmeldeseite,
    danach kommt man hier heraus und wird in die App zurückgeschickt — jetzt
    mit gültiger Sitzung.
    """
    if not SSO_ENABLED:
        raise HTTPException(status_code=404, detail="SSO ist hier nicht eingerichtet")
    return RedirectResponse(url=f"{PUBLIC_URL}/", status_code=302)


@router.post("/auth/sso", response_model=VerifyResponse)
async def sso_login(request: Request) -> VerifyResponse:
    """Tauscht die Anmeldung am vorgelagerten Portal gegen ein fmis-Token, damit
    man sich nicht zweimal anmeldet. Der Kopf Remote-Email stammt aus Authelias
    ForwardAuth-Antwort; die Middleware-Kette entfernt vorher eine vom Client
    mitgeschickte Fassung.

    Sicherheitsvoraussetzung: Dieser Pfad MUSS über einen eigenen Traefik-Router
    mit der ForwardAuth-Middleware laufen (Router "fmis-sso" in
    docker-compose.yml, Priorität über dem API-Router). Sonst landet die
    Anfrage beim ungeschützten API-Router, und der Kopf wäre frei erfindbar.
    Deshalb ist SSO_ENABLED standardmässig aus und gehört nur dort gesetzt, wo
    dieser Router existiert.
    """
    if not SSO_ENABLED:
        raise HTTPException(status_code=404, detail="SSO ist hier nicht eingerichtet")
    if not _von_traefik(request.client.host if request.client else ""):
        raise HTTPException(status_code=403, detail="SSO nur ueber das Portal")

    email = (request.headers.get(SSO_EMAIL_HEADER) or "").lower().strip()
    if not email:
        raise HTTPException(status_code=401, detail="Keine Portal-Anmeldung erkannt")
    groups = parse_groups(request.headers.get(SSO_GROUPS_HEADER))
    groups_text = ", ".join(groups) or None

    async with pool.connection() as conn:
        mapped_role = await _role_for_groups(conn, groups)
        row = await (
            await conn.execute("select id, sso_managed from users where email = %s", (email,))
        ).fetchone()
        if row is None and mapped_role:
            # Neue Adresse in einer zugeordneten Gruppe: sofort aktiv mit der Rolle der Gruppe
            user_id = str(uuidlib.uuid4())
            await conn.execute(
                "insert into users (id, email, role_id, status, sso_managed, sso_groups) "
                "values (%s, %s, %s, 'active', true, %s)",
                (user_id, email, mapped_role, groups_text),
            )
        else:
            user_id = await _find_or_create_user(conn, email)
            if user_id is None:
                raise HTTPException(status_code=403, detail="Adresse ist für FMIS nicht zugelassen")
            if row is not None and row[1]:
                # per Gruppe verwaltet: Rolle nachführen; ohne passende Gruppe gesperrt
                if mapped_role:
                    await conn.execute("update users set role_id = %s, status = 'active' where id = %s", (mapped_role, user_id))
                else:
                    await conn.execute("update users set status = 'disabled' where id = %s", (user_id,))
        await conn.execute(
            "update users set last_login_at = now(), sso_groups = %s where id = %s", (groups_text, user_id)
        )
        status_row = await (
            await conn.execute("select status from users where id = %s", (user_id,))
        ).fetchone()
        await conn.commit()

    if status_row is None or status_row[0] == "pending":
        raise HTTPException(
            status_code=403, detail="Konto wartet auf Freischaltung durch einen Admin"
        )
    if status_row[0] != "active":
        raise HTTPException(status_code=403, detail="Konto ist gesperrt (Gruppe/Rolle im Portal prüfen)")

    return VerifyResponse(access_token=_issue_session_jwt(user_id, sso=True))


@router.post("/auth/password-login", response_model=VerifyResponse)
async def password_login(body: PasswordLoginBody) -> VerifyResponse:
    """Nur für Test-/Entwicklungsumgebungen (TEST_LOGIN_PASSWORD gesetzt) —
    loggt direkt als INITIAL_ADMIN_EMAIL ein, ohne Magic-Link/E-Mail-Versand.
    In Produktion ist TEST_LOGIN_PASSWORD leer, der Endpunkt lehnt dann immer ab.
    """
    if not TEST_LOGIN_PASSWORD or body.password != TEST_LOGIN_PASSWORD:
        raise HTTPException(status_code=401, detail="Ungültiges Passwort")
    if not INITIAL_ADMIN_EMAIL:
        raise HTTPException(status_code=500, detail="INITIAL_ADMIN_EMAIL ist nicht konfiguriert")

    async with pool.connection() as conn:
        row = await (
            await conn.execute("select id from users where email = %s", (INITIAL_ADMIN_EMAIL,))
        ).fetchone()
        if row:
            user_id = row[0]
            await conn.execute(
                "update users set last_login_at = now() where id = %s", (user_id,)
            )
        else:
            user_id = str(uuidlib.uuid4())
            await conn.execute(
                "insert into users (id, email, role_id, status, last_login_at) "
                "values (%s, %s, %s, 'active', now())",
                (user_id, INITIAL_ADMIN_EMAIL, ADMIN_ROLE_ID),
            )
        await conn.commit()

    return VerifyResponse(access_token=_issue_session_jwt(user_id))


# Die App erkennt daran «Gerätefreigabe abgelaufen» (statt «Anmeldung ungültig»)
DEVICE_ENDED_HEADERS = {"X-Fmis-Device": "ended"}
DEVICE_READONLY_HEADERS = {"X-Fmis-Device": "readonly"}


async def _device_state(conn, session_id: str, user_id: str) -> DeviceState:
    """Freigabe zum Token eines Geräts; 401, sobald sie beendet oder abgelaufen ist."""
    row = None
    if DEVICE_LOGIN_ENABLED:
        row = await (
            await conn.execute(
                "select device_name, level, readonly, idle_hours, approved_at, active_until, ended_at "
                "from device_sessions where id = %s and user_id = %s",
                (session_id, user_id),
            )
        ).fetchone()
    if row is None or not is_active(datetime.now(timezone.utc), row[4], row[5], row[6], row[1], row[2]):
        raise HTTPException(status_code=401, detail="Die Freigabe dieses Geräts ist abgelaufen", headers=DEVICE_ENDED_HEADERS)
    return DeviceState(
        id=session_id, name=row[0], level=row[1], readonly=is_readonly(row[1], row[2]), idle_hours=row[3],
        approved_at=row[4], active_until=row[5],
    )


async def require_auth(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> CurrentUser:
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Ungültiges oder abgelaufenes Token")

    # Kein 401 mehr bei alter Portal-Prüfung: Das Token trägt die alltäglichen Funktionen bis exp.
    # Nur die Verwaltung verlangt eine frische Prüfung (require_permission, ensure_portal_fresh).
    fresh = portal_fresh(payload.get("sso_at"), time.time(), SSO_ENABLED, SSO_MAX_AGE_HOURS)

    user_id = payload.get("sub")
    # Rolle/Status werden bei JEDEM Request frisch geladen (kein Claim im JWT) —
    # Admin-Aktionen (Rolle ändern, Nutzer sperren, Modul deaktivieren) wirken
    # so sofort, ohne Token-Blacklist verwalten zu müssen.
    async with pool.connection() as conn:
        row = await (
            await conn.execute(
                """
                select u.email, u.status, r.name, r.permissions
                from users u
                left join roles r on r.id = u.role_id
                where u.id = %s
                """,
                (user_id,),
            )
        ).fetchone()
        if row is None or row[1] != "active":
            raise HTTPException(status_code=401, detail="Konto nicht aktiv")
        device = None
        everyday: set[str] = set()
        if "dev" in payload:
            device = await _device_state(conn, str(payload["dev"]), user_id)
            if device.level == "alltag":
                role = await (await conn.execute("select permissions from roles where id = %s", (EVERYDAY_ROLE_ID,))).fetchone()
                everyday = set(role[0] or []) if role else set()

    email, _status, role_name, permissions = row
    own = set(permissions or [])
    if device is None:
        return CurrentUser(id=user_id, email=email, role=role_name, permissions=own, portal_fresh=fresh)

    if blocks_request(request.method, request.url.path, device.level, device.readonly):
        raise HTTPException(status_code=423, detail="Dieses Gerät darf im Moment nur lesen", headers=DEVICE_READONLY_HEADERS)
    return CurrentUser(
        id=user_id, email=email, role=role_name, device=device,
        permissions=device_permissions(own, everyday, device.level, device.readonly),
        # nie Verwaltung, auch dort nicht, wo es kein Portal gibt
        portal_fresh=False,
    )


def ensure_personal(user: CurrentUser) -> None:
    """Nur mit persönlicher Anmeldung, nicht von einem freigegebenen Gerät: weitere Geräte freigeben, dauerhafte
    Zugänge (Kalender-Link, Schlüssel) und persönliche Einstellungen."""
    if user.device is not None:
        raise HTTPException(status_code=403, detail="Das geht nur auf deinem persönlichen Gerät")


async def require_personal(user: CurrentUser = Depends(require_auth)) -> CurrentUser:
    ensure_personal(user)
    return user


def ensure_portal_fresh(user: CurrentUser) -> None:
    """Verwaltung nur mit frischer Portal-Prüfung (SSO_MAX_AGE_HOURS). Für Stellen, die ein
    Verwaltungsrecht von Hand prüfen statt über require_permission (z.B. mailbox.py)."""
    if not user.portal_fresh:
        raise HTTPException(
            status_code=403,
            detail="Für die Verwaltung braucht es eine Bestätigung im Portal (letzte Prüfung zu alt).",
            headers=PORTAL_REQUIRED_HEADERS,
        )


def require_permission(permission: str):
    async def checker(user: CurrentUser = Depends(require_auth)) -> CurrentUser:
        if permission not in user.permissions:
            raise HTTPException(status_code=403, detail=f"Fehlende Berechtigung: {permission}")
        if permission in PORTAL_FRESH_PERMISSIONS:
            ensure_portal_fresh(user)
        return user

    return checker


@router.get("/auth/me", response_model=MeResponse)
async def me(user: CurrentUser = Depends(require_auth)) -> MeResponse:
    return MeResponse(email=user.email, role=user.role, permissions=sorted(user.permissions), device=user.device)
