"""Regeln der KI-Schnittstelle ohne Datenbank, FastAPI und MCP-Paket (damit lokal testbar, test_ki_regeln.py).

Schlüssel, Netzprüfung, Ratenbremse, Zeilen-/Grössenlimit, Sperrliste. Was hier steht, entscheidet über den Zugang:
Änderungen nur mit Test.
"""

from __future__ import annotations

import base64
import datetime as dt
import decimal
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import time
import uuid
from collections import deque
from dataclasses import dataclass
from typing import Any, Iterable

# ── Schlüssel ─────────────────────────────────────────────────────────────────────────────────────────────────────
VORSATZ = "fmis_ki_"
LAUFZEIT_VORGABE_TAGE = 90
LAUFZEIT_MAX_TAGE = 365
# Wer Admin ist, bestimmt im übrigen Code dieses Recht (Verwaltung, admin.py, Frontend useHasPermission)
ADMIN_RECHT = "core:users:manage"
# Länger ist nie ein Schlüssel (Vorsatz + 43 Zeichen); schützt vor riesigen Köpfen
MAX_SCHLUESSEL_LAENGE = 100
MAX_AKTIVE_SCHLUESSEL = 10


def neuer_schluessel() -> str:
    """256 Bit Zufall, URL-sicher, mit erkennbarem Vorsatz (findet sich in Logs und bei Geheimnis-Scans)."""
    return VORSATZ + secrets.token_urlsafe(32)


def schluessel_hash(schluessel: str) -> str:
    return hashlib.sha256(schluessel.encode()).hexdigest()


def schluessel_aus_kopf(authorization: str | None) -> str | None:
    """Schlüssel aus «Authorization: Bearer fmis_ki_…». Alles andere (auch ein gewöhnliches JWT der App): None."""
    if not authorization:
        return None
    art, _, wert = authorization.strip().partition(" ")
    wert = wert.strip()
    if art.lower() != "bearer" or not wert.startswith(VORSATZ) or len(wert) > MAX_SCHLUESSEL_LAENGE:
        return None
    if not re.fullmatch(r"[A-Za-z0-9_\-]+", wert):
        return None
    return wert


def laufzeit_tage(tage: int | None) -> int:
    """Gewünschte Laufzeit; ohne Angabe 90 Tage, erlaubt 1 bis 365."""
    if tage is None:
        return LAUFZEIT_VORGABE_TAGE
    if isinstance(tage, bool) or not isinstance(tage, int) or not 1 <= tage <= LAUFZEIT_MAX_TAGE:
        raise ValueError(f"Laufzeit 1 bis {LAUFZEIT_MAX_TAGE} Tage")
    return tage


def schluessel_gilt(
    jetzt: dt.datetime,
    expires_at: dt.datetime | None,
    revoked_at: dt.datetime | None,
    user_status: str | None,
    rechte: Iterable[str] | None,
) -> bool:
    """Jede Anfrage frisch: Schlüssel nicht widerrufen, nicht abgelaufen, Person aktiv und (noch) Admin."""
    if expires_at is None or revoked_at is not None:
        return False
    if jetzt >= expires_at:
        return False
    if user_status != "active":
        return False
    return ADMIN_RECHT in set(rechte or ())


# ── Netz ──────────────────────────────────────────────────────────────────────────────────────────────────────────
NETZE_VORGABE = "192.168.0.0/24,127.0.0.0/8,::1/128"

Netz = ipaddress.IPv4Network | ipaddress.IPv6Network


def netze_lesen(text: str | None) -> list[Netz]:
    """KI_NETZE (kommagetrennte CIDR). Ein unlesbarer Eintrag ist ein Fehler (ValueError): lieber gar kein Zugang
    als ein falsch verstandener."""
    netze = []
    for teil in (NETZE_VORGABE if text is None else text).split(","):
        teil = teil.strip()
        if teil:
            netze.append(ipaddress.ip_network(teil, strict=False))
    return netze


def client_adresse(gegenstelle: str | None, x_forwarded_for: str | None, von_proxy: bool) -> str | None:
    """Adresse des Aufrufers.

    Kommt die Anfrage vom eigenen Proxy (Traefik), zählt der RECHTESTE Eintrag von X-Forwarded-For: den hängt Traefik
    selbst an, alles links davon kann der Aufrufer frei erfinden. Sonst zählt die Gegenstelle selbst, und ein
    mitgeschicktes X-Forwarded-For wird nicht geglaubt (ein anderer Container im selben Docker-Netz könnte es setzen).
    Unlesbar: None (= kein Zugang)."""
    roh = gegenstelle or ""
    if von_proxy and x_forwarded_for:
        roh = x_forwarded_for.split(",")[-1].strip()
    try:
        return str(ipaddress.ip_address(roh))
    except ValueError:
        return None


def im_netz(adresse: str | None, netze: list[Netz]) -> bool:
    if not adresse:
        return False
    try:
        ip = ipaddress.ip_address(adresse)
    except ValueError:
        return False
    # IPv4 in IPv6 verpackt (::ffff:192.168.0.5): wie IPv4 behandeln
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip.version == n.version and ip in n for n in netze)


def hosts_lesen(public_url: str, zusatz: str | None) -> list[str]:
    """Erlaubte Host-Köpfe (Schutz vor DNS-Rebinding des MCP-Pakets): Host von PUBLIC_URL plus KI_HOSTS."""
    from urllib.parse import urlparse

    hosts: list[str] = []
    netloc = urlparse(public_url).netloc
    if netloc:
        hosts.append(netloc.lower())
    for teil in (zusatz or "").split(","):
        teil = teil.strip().lower()
        if teil and teil not in hosts:
            hosts.append(teil)
    return hosts


# ── Ratenbremse ───────────────────────────────────────────────────────────────────────────────────────────────────
class Ratenbremse:
    """Höchstens `je_minute` Anfragen je Schlüssel in 60 Sekunden (gleitend). Nur im Speicher dieses Prozesses."""

    def __init__(self, je_minute: int = 60, uhr=time.monotonic) -> None:
        self.je_minute = je_minute
        self.uhr = uhr
        self._zeiten: dict[str, deque[float]] = {}

    def erlauben(self, schluessel_id: str) -> bool:
        jetzt = self.uhr()
        zeiten = self._zeiten.setdefault(schluessel_id, deque())
        while zeiten and jetzt - zeiten[0] >= 60:
            zeiten.popleft()
        if len(zeiten) >= self.je_minute:
            return False
        zeiten.append(jetzt)
        if len(self._zeiten) > 1000:  # nie unbegrenzt wachsen: leere Einträge weg
            for k in [k for k, v in self._zeiten.items() if not v or jetzt - v[-1] >= 60]:
                del self._zeiten[k]
        return True


# ── Abfragen: Limit und Abschneiden ───────────────────────────────────────────────────────────────────────────────
LIMIT_VORGABE = 200
LIMIT_MAX = 2000
# Antwortgrösse (JSON der Zeilen, Zeichen): darüber wird abgeschnitten
MAX_ANTWORT_ZEICHEN = 400_000
# einzelne lange Texte (z.B. Geometrie, Notizen) in der Antwort kürzen
MAX_ZELLE_ZEICHEN = 4000
MAX_ABFRAGE_ZEICHEN = 20_000
PROTOKOLL_ABFRAGE_ZEICHEN = 2000
PROTOKOLL_TAGE = 90


def limit_klemmen(limit: Any) -> int:
    if limit is None or isinstance(limit, bool):
        return LIMIT_VORGABE
    try:
        n = int(limit)
    except (TypeError, ValueError):
        return LIMIT_VORGABE
    return max(1, min(n, LIMIT_MAX))


def kuerzen(text: str | None, n: int) -> str | None:
    if text is None:
        return None
    return text if len(text) <= n else text[: max(0, n - 1)] + "…"


def json_wert(wert: Any) -> Any:
    """Wert einer Datenbankzelle als JSON-fähiger Wert."""
    if wert is None or isinstance(wert, (bool, int)):
        return wert
    if isinstance(wert, float):
        return wert if wert == wert and wert not in (float("inf"), float("-inf")) else str(wert)
    if isinstance(wert, str):
        return kuerzen(wert, MAX_ZELLE_ZEICHEN)
    if isinstance(wert, decimal.Decimal):
        return str(wert)
    if isinstance(wert, (dt.datetime, dt.date, dt.time)):
        return wert.isoformat()
    if isinstance(wert, dt.timedelta):
        return str(wert)
    if isinstance(wert, uuid.UUID):
        return str(wert)
    if isinstance(wert, (bytes, bytearray, memoryview)):
        roh = bytes(wert)
        return f"<{len(roh)} Bytes>" if len(roh) > 64 else "base64:" + base64.b64encode(roh).decode()
    if isinstance(wert, dict):
        return {str(k): json_wert(v) for k, v in wert.items()}
    if isinstance(wert, (list, tuple)):
        return [json_wert(v) for v in wert]
    return kuerzen(str(wert), MAX_ZELLE_ZEICHEN)


class Begrenzer:
    """Sammelt Zeilen bis zum Limit bzw. zur Antwortgrösse. `nehmen` gibt False, sobald nichts mehr dazu darf; die
    Zeile, die das merkt, wird nicht übernommen und `abgeschnitten` ist dann True. Gelesen werden höchstens
    limit + 1 Zeilen: die eine mehr zeigt, dass es weitere gäbe. Das SQL selbst bleibt unverändert."""

    def __init__(self, limit: int, max_zeichen: int = MAX_ANTWORT_ZEICHEN) -> None:
        self.limit = limit
        self.max_zeichen = max_zeichen
        self.zeilen: list[list[Any]] = []
        self.zeichen = 0
        self.abgeschnitten = False

    def nehmen(self, zeile: Iterable[Any]) -> bool:
        if len(self.zeilen) >= self.limit:
            self.abgeschnitten = True
            return False
        werte = [json_wert(v) for v in zeile]
        groesse = len(json.dumps(werte, ensure_ascii=False))
        if self.zeilen and self.zeichen + groesse > self.max_zeichen:
            self.abgeschnitten = True
            return False
        self.zeilen.append(werte)
        self.zeichen += groesse
        return True


# ── Datenbank-Rolle ───────────────────────────────────────────────────────────────────────────────────────────────
ROLLE = "fmis_ki"
_ZWECK = b"fmis KI-Schnittstelle: Passwort der Datenbank-Rolle fmis_ki, v1"


def rollen_passwort(server_geheimnis: str) -> str:
    """Passwort der Rolle fmis_ki, aus dem Server-Geheimnis abgeleitet: nirgends gespeichert, in allen Prozessen
    gleich. Wer das Server-Geheimnis kennt, könnte ohnehin Admin-Anmeldungen ausstellen."""
    return hmac.new(server_geheimnis.encode(), _ZWECK, hashlib.sha256).hexdigest()


# ── Sperrliste: ganze Tabellen, die fmis_ki nie lesen darf ─────────────────────────────────────────────────────
# Anmelde-Geheimnisse und Zugänge zu Fremdsystemen. Gilt in allen Schemata (Modul-Schemata ausdrücklich genannt).
SPERRLISTE: dict[str, str] = {
    "public.api_tokens": "KI-Schlüssel (Hash)",
    "public.ki_zugriffe": "Protokoll der KI-Zugriffe (eigene Abfragetexte, Schlüssel)",
    "public.login_tokens": "Anmelde-Links (Hash)",
    "public.device_sessions": "Gerätefreigaben (Code- und Geheimnis-Hash)",
    "public.mail_link": "Mail-Abruf: Host, Benutzer, Passwort",
    "public.user_links": "persönliche Links (Adressen können Schlüssel enthalten)",
    "betrieb.duty_feed_tokens": "Kalender-Links (der Schlüssel ist das Geheimnis)",
    "betrieb.shop_link": "Shop-Schnittstelle: Adresse und Schlüssel",
    "dairy.milk_public_link": "Link der Milchmeldung ohne Anmeldung (der Schlüssel ist das Geheimnis)",
    "dairy_schafe.milk_public_link": "Link der Milchmeldung ohne Anmeldung (der Schlüssel ist das Geheimnis)",
}

# Spaltennamen, die nach Geheimnis klingen. Steht so eine Spalte in einer Tabelle ausserhalb der Sperrliste, muss
# sie unten als harmlos eingetragen sein (test_ki_sperrliste.py), sonst bricht der Test.
VERDAECHTIG = re.compile(
    r"token|secret|geheim|passw|hash|key|schluessel|schlüssel|credential|zugang|p256dh|auth|endpoint|cookie|"
    r"session|login|username|benutzer|api_|_api|^pin$|^pin_|_pin$|signatur|privat",
    re.I,
)

# Harmlos je Spaltenname (in allen Tabellen): Verweise und Codes, keine Geheimnisse
HARMLOS_SPALTEN: dict[str, str] = {
    "import_key": "Kennung der Importzeile (Duplikatprüfung)",
    "animal_key": "normalisierte Ohrmarke",
    "sire_key": "normalisierte Ohrmarke des Vaters",
    "dam_key": "normalisierte Ohrmarke der Mutter",
    "template_key": "Vorlage einer Wartungsarbeit",
    "task_key": "Kennung der Arbeit",
    "form_key": "Kennung des Formulars",
    "module_key": "Modul-Instanz",
    "session_date": "Datum der Melkung",
    "last_login_at": "Zeitpunkt der letzten Anmeldung",
}
# Harmlos je schema.tabelle.spalte
HARMLOS: dict[str, str] = {
    "wiesenjournal.journal_einstellungen.schluessel": "Name einer Journal-Einstellung (kein Geheimnis)",
    "public.modules.key": "Kennung der Modul-Instanz",
    "betrieb.school_notices.key": "Kennung eines Hinweises aus dem Stundenplan",
    "tiere.reader_pools.signature": "Prüfsumme aus Name, Anzahl und Inhalt einer Lesegerät-Gruppe (Duplikate)",
}


def verdaechtige_spalten(tabellen: dict[str, list[str]]) -> list[str]:
    """schema.tabelle.spalte mit verdächtigem Namen ausserhalb der Sperrliste und nicht als harmlos eingetragen."""
    aus = []
    for tabelle, spalten in sorted(tabellen.items()):
        if tabelle in SPERRLISTE:
            continue
        for sp in spalten:
            if VERDAECHTIG.search(sp) and sp not in HARMLOS_SPALTEN and f"{tabelle}.{sp}" not in HARMLOS:
                aus.append(f"{tabelle}.{sp}")
    return aus


@dataclass(frozen=True)
class Werkzeugaufruf:
    """Eine Zeile für ki_zugriffe."""

    schluessel_id: str
    werkzeug: str
    zeilen: int | None
    dauer_ms: int
    ok: bool
    fehler: str | None = None
    abfrage: str | None = None
