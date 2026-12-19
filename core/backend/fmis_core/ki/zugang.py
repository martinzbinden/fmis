"""Eingang /mcp: Schalter, Heimnetz, Schlüssel, Bremse; danach der MCP-Server (werkzeuge.py).

Reihenfolge je Anfrage (nichts davon wird zwischengespeichert):
  1. KI_MCP aus → 404. Rolle fmis_ki nicht eingerichtet → 503.
  2. Adresse des Aufrufers nicht in KI_NETZE → 403 (zweite Schicht hinter dem Traefik-Router, docker-compose.yml).
  3. Kopf «Authorization: Bearer fmis_ki_…»: Hash bekannt, nicht widerrufen, nicht abgelaufen, Person aktiv und Admin.
     Sonst 401, immer mit demselben Text. Ein gewöhnliches Token der App (JWT) gilt hier nie; umgekehrt kennt
     auth.require_auth nur JWTs, ein KI-Schlüssel gilt also nirgends sonst.
  4. Mehr als 60 Anfragen je Minute und Schlüssel → 429.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, AsyncIterator

from mcp.server.transport_security import TransportSecuritySettings

from ..auth import JWT_SECRET, PUBLIC_URL, _von_traefik
from ..db import get_pool
from . import datenbank, protokoll, regeln, werkzeuge

log = logging.getLogger("uvicorn.error")

KI_MCP = os.environ.get("KI_MCP", "true").strip().lower() not in ("false", "0", "aus", "nein", "")
try:
    KI_NETZE = regeln.netze_lesen(os.environ.get("KI_NETZE"))
except ValueError:
    log.error("KI-Schnittstelle aus: KI_NETZE ist nicht lesbar")
    KI_NETZE = []
KI_HOSTS = regeln.hosts_lesen(PUBLIC_URL, os.environ.get("KI_HOSTS"))
RATE_JE_MINUTE = 60

_bremse = regeln.Ratenbremse(RATE_JE_MINUTE)
_server = werkzeuge.bauen() if KI_MCP else None
_innen = None
if _server is not None:
    _innen = _server.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=KI_HOSTS,
            allowed_origins=[f"https://{h}" for h in KI_HOSTS],
        ),
        # Anfragen der KI sind klein; eine lange SQL-Abfrage hat höchstens 20 000 Zeichen
        max_request_body_size=256 * 1024,
    )


async def _antwort(send, status: int, text: str, kopf: dict[str, str] | None = None) -> None:
    body = json.dumps({"error": text}, ensure_ascii=False).encode()
    headers = [(b"content-type", b"application/json; charset=utf-8"), (b"cache-control", b"no-store")]
    headers += [(k.lower().encode(), v.encode()) for k, v in (kopf or {}).items()]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


def _kopf(scope: dict[str, Any], name: bytes) -> str | None:
    werte = [v for k, v in scope.get("headers") or [] if k.lower() == name]
    if len(werte) != 1:  # fehlt oder mehrfach: nicht raten
        return None
    try:
        return werte[0].decode("latin-1")
    except UnicodeDecodeError:
        return None


async def _schluessel_pruefen(schluessel: str) -> str | None:
    """id des Schlüssels, wenn er jetzt gilt; sonst None. Suche über den Hash (eindeutiger Index)."""
    async with get_pool("public").connection() as conn:
        row = await (
            await conn.execute(
                """
                select t.id, t.expires_at, t.revoked_at, u.status, r.permissions
                from api_tokens t join users u on u.id = t.user_id left join roles r on r.id = u.role_id
                where t.token_hash = %s
                """,
                (regeln.schluessel_hash(schluessel),),
            )
        ).fetchone()
        if row is None or not regeln.schluessel_gilt(datetime.now(timezone.utc), row[1], row[2], row[3], row[4]):
            return None
        await conn.execute("update api_tokens set last_used_at = now() where id = %s", (row[0],))
        await conn.commit()
    return str(row[0])


class KiZugang:
    """ASGI-Anwendung für den Pfad /mcp (backend/app/main.py)."""

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or _innen is None:
            await _antwort(send, 404, "Not Found")
            return
        if not datenbank.bereit():
            await _antwort(send, 503, "KI-Schnittstelle nicht eingerichtet")
            return
        peer = (scope.get("client") or ("", 0))[0]
        adresse = regeln.client_adresse(peer, _kopf(scope, b"x-forwarded-for"), _von_traefik(peer))
        if not regeln.im_netz(adresse, KI_NETZE):
            await _antwort(send, 403, "Forbidden")
            return
        schluessel = regeln.schluessel_aus_kopf(_kopf(scope, b"authorization"))
        token_id = await _schluessel_pruefen(schluessel) if schluessel else None
        if token_id is None:
            await _antwort(send, 401, "Unauthorized", {"WWW-Authenticate": 'Bearer realm="fmis-ki"'})
            return
        if not _bremse.erlauben(token_id):
            await _antwort(send, 429, "Too Many Requests", {"Retry-After": "60"})
            return
        merke = werkzeuge.schluessel_id.set(token_id)
        try:
            await _innen(scope, receive, send)
        finally:
            werkzeuge.schluessel_id.reset(merke)


@contextlib.asynccontextmanager
async def lebenszyklus() -> AsyncIterator[None]:
    """Im Lifespan der App nach run_migrations(): Rolle einrichten, Protokoll aufräumen, MCP-Sitzungsverwaltung."""
    if _server is None or _innen is None:
        log.info("KI-Schnittstelle aus (KI_MCP)")
        yield
        return
    if KI_NETZE:
        try:
            await datenbank.einrichten(JWT_SECRET)
        except Exception as exc:  # noqa: BLE001 - die App startet auch ohne KI-Schnittstelle
            log.error("KI-Schnittstelle aus: Einrichten fehlgeschlagen (%s)", type(exc).__name__)
    try:
        await protokoll.aufraeumen()
    except Exception as exc:  # noqa: BLE001
        log.warning("KI-Schnittstelle: Protokoll nicht aufgeräumt (%s)", type(exc).__name__)
    async with _server.session_manager.run():
        yield
