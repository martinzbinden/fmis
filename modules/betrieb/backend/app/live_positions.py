"""Wer ist gerade wo: letzte Position je Gerät mit laufender Aufzeichnung.

Ein Gerät, auf dem das Tracking läuft, meldet (solange es online ist, alle ca. 12 s und nur bei Bewegung, sonst
höchstens alle 90 s) seine letzte Position; der PC zeigt die anderen Maschinen auf der Karte
(frontend/src/lib/liveShare.ts). Die Spur selbst geht wie bisher über den Sync (Tabelle tracks).

Bewusst nur im Arbeitsspeicher des Backends (ein uvicorn-Prozess, siehe backend/Dockerfile): je Gerät genau ein
Eintrag, keine zweite Spur-Historie, nichts in der Datenbank, also auch nichts in Sicherungen, Prod-Abzügen oder der
Testumgebung. Ein Neustart löscht alles, die nächste Meldung (≤ 90 s) stellt es wieder her. Beim Stopp löscht das
Gerät seinen Eintrag; was nicht mehr gemeldet wird, verfällt nach EXPIRE_S.

Zeit: Gerätezeit wird nie als Zeitstempel übernommen (Uhren gehen falsch). Das Gerät schickt nur das Alter seiner
Position (age_ms); der Server rechnet mit seiner eigenen Uhr.

Rechte: melden und löschen = betrieb:tracking:write (wer aufzeichnen darf), abrufen = betrieb:tracking:read (wer
die Spuren lesen darf).
"""

import time
from dataclasses import dataclass
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from core.backend.fmis_core.auth import CurrentUser, require_auth
from .tables import TABLE_AREA

router = APIRouter()

AREA = TABLE_AREA["tracks"]
#: Danach nicht mehr ausgeliefert und beim nächsten Zugriff gelöscht (Sekunden)
EXPIRE_S = 600
#: Obergrenze der Einträge (Schutz gegen Fluten; ein Betrieb hat eine Handvoll Maschinen)
MAX_ENTRIES = 200
#: Positionen, die beim Melden schon älter sind, nimmt der Server nicht an (GPS weg)
MAX_AGE_ON_REPORT_S = 120


class PositionReport(BaseModel):
    device_id: UUID
    track_id: UUID
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracy_m: float | None = Field(default=None, ge=0, le=10_000)
    speed_ms: float | None = Field(default=None, ge=0, le=100)
    heading_deg: float | None = Field(default=None, ge=0, le=360)
    #: Alter der Position beim Senden (Gerät: jetzt − Zeit des GPS-Punkts)
    age_ms: int = Field(default=0, ge=0)
    machine: str | None = Field(default=None, max_length=200)
    machine_id: UUID | None = None
    work_type: str | None = Field(default=None, max_length=200)
    #: wer fährt (Angabe beim Start der Aufzeichnung), sonst das Konto
    operator: str | None = Field(default=None, max_length=200)
    started_at: str | None = Field(default=None, max_length=40)


@dataclass
class Entry:
    report: PositionReport
    email: str
    #: Serverzeit (time.time()) des GPS-Punkts
    seen_at: float


class LivePositions:
    """Letzte Position je Gerät; `now` ist für Tests einstellbar."""

    def __init__(self, now=time.time) -> None:
        self._now = now
        self._entries: dict[UUID, Entry] = {}

    def _purge(self) -> None:
        limit = self._now() - EXPIRE_S
        for key in [k for k, e in self._entries.items() if e.seen_at < limit]:
            del self._entries[key]

    def put(self, report: PositionReport, email: str) -> bool:
        """Ersetzt den Eintrag des Geräts. False: zu alt, nicht angenommen."""
        self._purge()
        if report.age_ms / 1000 > MAX_AGE_ON_REPORT_S:
            return False
        if report.device_id not in self._entries and len(self._entries) >= MAX_ENTRIES:
            raise HTTPException(status_code=429, detail="Zu viele Positionen")
        self._entries[report.device_id] = Entry(report, email, self._now() - report.age_ms / 1000)
        return True

    def drop(self, device_id: UUID, email: str) -> bool:
        """Beim Stopp: nur wer gemeldet hat, löscht."""
        e = self._entries.get(device_id)
        if e is None or e.email != email:
            return False
        del self._entries[device_id]
        return True

    def listing(self) -> list[dict]:
        self._purge()
        now = self._now()
        out = []
        for e in sorted(self._entries.values(), key=lambda x: x.seen_at, reverse=True):
            r = e.report
            out.append({
                "device_id": str(r.device_id),
                "track_id": str(r.track_id),
                "lat": r.lat,
                "lng": r.lng,
                "accuracy_m": r.accuracy_m,
                "speed_ms": r.speed_ms,
                "heading_deg": r.heading_deg,
                "machine": r.machine,
                "machine_id": str(r.machine_id) if r.machine_id else None,
                "work_type": r.work_type,
                "started_at": r.started_at,
                "operator": r.operator or e.email,
                "age_s": max(0.0, round(now - e.seen_at, 1)),
            })
        return out

    def __len__(self) -> int:
        return len(self._entries)


store = LivePositions()


def _need(user: CurrentUser, access: str) -> None:
    if f"{AREA}:{access}" not in user.permissions:
        raise HTTPException(status_code=403, detail="Keine Berechtigung für Tracking")


@router.post("/live/position", status_code=204)
async def report_position(body: PositionReport, user: CurrentUser = Depends(require_auth)) -> Response:
    _need(user, "write")
    store.put(body, user.email)
    return Response(status_code=204)


@router.delete("/live/position/{device_id}", status_code=204)
async def stop_sharing(device_id: UUID, user: CurrentUser = Depends(require_auth)) -> Response:
    _need(user, "write")
    store.drop(device_id, user.email)
    return Response(status_code=204)


@router.get("/live/positions")
async def list_positions(user: CurrentUser = Depends(require_auth)) -> dict:
    _need(user, "read")
    return {"expire_s": EXPIRE_S, "positions": store.listing()}
