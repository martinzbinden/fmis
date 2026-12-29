"""Dienstplan als Kalender-Abo (ICS) für den Handykalender.

Jede Person bekommt einen geheimen Link (duty_feed_tokens, schema/server/
0005, nicht synchronisiert); ein Link ohne Person zeigt alle Dienste. Der
Kalender ruft ihn ohne Anmeldung ab — darum ist der Link selbst das
Geheimnis und kann jederzeit gesperrt werden. Inhalt: eingeteilte Dienste
von 30 Tagen zurück bis 180 Tage voraus, Ortszeit Europe/Zurich.

Die Zeit-App (Repo zeitlohn, app/common/dienstplan.py) liest denselben Link intern.
Darauf verlässt sie sich, test_duty_feed.py hält es fest:
- X-FMIS-SCOPE: `person` oder `alle`; die Zeit-App zeigt nur `person` an
- UID beginnt mit duty_shifts.id (für den Link ?dienst= im Dienstplan)
- DTSTART/DTEND mit TZID als Ortszeit, SUMMARY als Titel
- STATUS:TENTATIVE: Woche noch nicht vom Büro bestätigt
- Begleitung (duty_companions): UID beginnt mit der id des begleiteten Dienstes, falls es ihn gibt
- Arbeiten ausserhalb der Dienste (duty_tasks): mit Uhrzeit wie ein Dienst, ohne Uhrzeit ganztägig
  (DTSTART;VALUE=DATE — die Zeit-App überspringt solche Termine)
- Schul- und Kurstage aus dem Stundenplan (duty_absences, kind `schule`): nur im persönlichen Link, ganztägig,
  UID beginnt mit `schule-`, dazu CATEGORIES:SCHULE. Die Zeit-App schlägt daraus Schultage zum Bestätigen vor.
"""

import json
import secrets
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from core.backend.fmis_core.auth import CurrentUser, require_personal
from core.backend.fmis_core.db import get_pool

pool = get_pool("betrieb")

# mit Anmeldung (Links verwalten) und ohne (Kalender ruft ab)
router = APIRouter()
public_router = APIRouter()

AREA = "betrieb:dienste"


def _need(user: CurrentUser, access: str) -> None:
    if f"{AREA}:{access}" not in user.permissions:
        raise HTTPException(status_code=403, detail="Keine Berechtigung für den Dienstplan")


class TokenRequest(BaseModel):
    person_id: UUID | None = None


class RevokeRequest(BaseModel):
    token: str


@router.post("/duty/feed-token")
async def create_token(body: TokenRequest, user: CurrentUser = Depends(require_personal)) -> dict[str, Any]:
    _need(user, "write")
    token = secrets.token_urlsafe(24)
    async with pool.connection() as conn:
        await conn.execute(
            "insert into duty_feed_tokens (token, person_id, created_by) values (%s, %s, %s)",
            (token, body.person_id, user.email),
        )
        await conn.commit()
    return {"token": token, "path": f"/betrieb/duty/feed/{token}.ics"}


@router.get("/duty/feed-tokens")
async def list_tokens(user: CurrentUser = Depends(require_personal)) -> list[dict[str, Any]]:
    _need(user, "write")
    async with pool.connection() as conn:
        rows = await (
            await conn.execute(
                "select token, person_id, created_by, created_at from duty_feed_tokens where revoked_at is null order by created_at"
            )
        ).fetchall()
    return [
        {"token": r[0], "person_id": str(r[1]) if r[1] else None, "created_by": r[2], "created_at": r[3].isoformat(), "path": f"/betrieb/duty/feed/{r[0]}.ics"}
        for r in rows
    ]


@router.post("/duty/feed-token/revoke")
async def revoke_token(body: RevokeRequest, user: CurrentUser = Depends(require_personal)) -> dict[str, bool]:
    _need(user, "write")
    async with pool.connection() as conn:
        await conn.execute("update duty_feed_tokens set revoked_at = now() where token = %s", (body.token,))
        await conn.commit()
    return {"ok": True}


_VTIMEZONE = """BEGIN:VTIMEZONE
TZID:Europe/Zurich
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE"""


def _in_range(d: date, frm: str | None, to: str | None) -> bool:
    """MM-DD von..bis inklusive; «von» nach «bis» heisst über den Jahreswechsel."""
    if not frm or not to:
        return True
    md = d.strftime("%m-%d")
    return frm <= md <= to if frm <= to else md >= frm or md <= to


def _blocks(entry: Any) -> list[tuple[int, int]]:
    """Ein Tag aus `times`: früher [Beginn, Dauer], jetzt [[Beginn, Dauer], …] (Lücken)."""
    if not isinstance(entry, list) or not entry:
        return []
    raw = entry if isinstance(entry[0], list) else [entry]
    out = []
    for b in raw:
        try:
            start, minutes = float(b[0]), float(b[1])
        except (TypeError, ValueError, IndexError):
            continue
        if minutes > 0 and 0 <= start < 1440:
            out.append((int(round(start / 15) * 15), int(round(minutes / 15) * 15) or 15))
    return sorted(out)


def effective_blocks(start_time: str, duration_min: int, times: str | None, summer_from: str | None, summer_to: str | None, d: date) -> list[tuple[str, int]]:
    """Zeitblöcke an diesem Datum (Beginn 'HH:MM', Dauer): Jahreszeit und Wochentag aus `times`
    (JSON, siehe frontend lib/duty.ts parseTimes), sonst die Standardzeit. Mehrere = Dienst mit Lücke."""
    if times:
        try:
            season = "sommer" if _in_range(d, summer_from or "04-01", summer_to or "10-31") else "winter"
            blocks = _blocks(json.loads(times).get(season, [])[d.weekday()])
            if blocks:
                return [(f"{s // 60 % 24:02d}:{s % 60:02d}", m) for s, m in blocks]
        except (ValueError, TypeError, IndexError, AttributeError):
            pass
    return [(start_time, duration_min)]


def school_title(notes: str | None) -> str:
    """«Schule 08:00–16:05 (Stundenplan NHB…)» → «Schule 08:00–16:05»; ohne Notiz «Schule»."""
    return (notes or "").split(" (Stundenplan", 1)[0].strip() or "Schule"


def _esc(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _fold(line: str) -> str:
    """Zeilen über 75 Bytes umbrechen (RFC 5545)."""
    out, cur = [], ""
    for ch in line:
        if len((cur + ch).encode("utf-8")) > 75:
            out.append(cur)
            cur = " " + ch
        else:
            cur += ch
    out.append(cur)
    return "\r\n".join(out)


def build_ics(name: str, shifts: list[dict[str, Any]], stamp: datetime, scope: str = "person") -> str:
    """Kalenderdatei aus Diensten (date, start_time 'HH:MM', duration_min,
    type_name, description, notes, person_name, id, tentative); all_day = ganzer Tag ohne Uhrzeit;
    category = Kennzeichen für die Zeit-App (SCHULE)."""
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Riedackerhof//FMIS Dienstplan//DE",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_esc(name)}",
        f"X-FMIS-SCOPE:{scope}",
        "X-WR-TIMEZONE:Europe/Zurich",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
        *_VTIMEZONE.split("\n"),
    ]
    dtstamp = stamp.strftime("%Y%m%dT%H%M%SZ")
    for s in shifts:
        if s.get("all_day"):
            when = [f"DTSTART;VALUE=DATE:{s['date']:%Y%m%d}", f"DTEND;VALUE=DATE:{s['date'] + timedelta(days=1):%Y%m%d}"]
        else:
            h, m = (int(x) for x in str(s["start_time"]).split(":")[:2])
            start = datetime.combine(s["date"], datetime.min.time()).replace(hour=h, minute=m)
            end = start + timedelta(minutes=max(1, int(s["duration_min"] or 60)))
            when = [f"DTSTART;TZID=Europe/Zurich:{start.strftime('%Y%m%dT%H%M%S')}", f"DTEND;TZID=Europe/Zurich:{end.strftime('%Y%m%dT%H%M%S')}"]
        summary = s["type_name"] + (f" – {s['person_name']}" if s.get("with_person") and s.get("person_name") else "")
        desc = "\n".join(x for x in (s.get("description"), s.get("notes")) if x)
        lines += [
            "BEGIN:VEVENT",
            f"UID:{s['id']}@fmis.riedackerhof.ch",
            f"DTSTAMP:{dtstamp}",
            *when,
            f"SUMMARY:{_esc(summary)}",
        ]
        if s.get("category"):
            lines.append(f"CATEGORIES:{s['category']}")
        if s.get("tentative"):
            lines.append("STATUS:TENTATIVE")
        if desc:
            lines.append(f"DESCRIPTION:{_esc(desc)}")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold(line) for line in lines) + "\r\n"


@public_router.get("/duty/feed/{token}.ics")
async def feed(token: str) -> Response:
    async with pool.connection() as conn:
        row = await (await conn.execute("select person_id from duty_feed_tokens where token = %s and revoked_at is null", (token,))).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Unbekannter oder gesperrter Link")
        person_id = row[0]
        person_name = None
        if person_id:
            p = await (await conn.execute("select name from duty_people where id = %s", (person_id,))).fetchone()
            person_name = p[0] if p else None
        today = date.today()
        rows = await (
            await conn.execute(
                """select s.id, s.date, t.start_time, t.duration_min, t.name, t.description, s.notes, p.name,
                          t.animal, t.times, t.summer_from, t.summer_to, t.active_from, t.active_to, t.active,
                          exists (select 1 from duty_weeks w where w.deleted_at is null and w.status = 'entwurf'
                                  and w.week_start = date_trunc('week', s.date)::date)
                   from duty_shifts s
                   join duty_types t on t.id = s.type_id
                   left join duty_people p on p.id = s.person_id
                   where s.deleted_at is null and s.person_id is not null
                     and s.date between %s and %s
                     and (%s::uuid is null or s.person_id = %s::uuid)
                   order by s.date, t.start_time""",
                (today - timedelta(days=30), today + timedelta(days=180), person_id, person_id),
            )
        ).fetchall()
        # Begleitung: mit dem begleiteten Dienst (erster Platz) und wer ihn macht
        comp = await (
            await conn.execute(
                """select c.id, c.date, t.start_time, t.duration_min, t.name, t.description, c.notes, p.name,
                          t.animal, t.times, t.summer_from, t.summer_to, t.active_from, t.active_to, t.active,
                          exists (select 1 from duty_weeks w where w.deleted_at is null and w.status = 'entwurf'
                                  and w.week_start = date_trunc('week', c.date)::date),
                          (select s.id from duty_shifts s where s.deleted_at is null and s.date = c.date and s.type_id = c.type_id
                           order by s.slot limit 1),
                          (select string_agg(pp.name, ', ' order by s.slot) from duty_shifts s join duty_people pp on pp.id = s.person_id
                           where s.deleted_at is null and s.date = c.date and s.type_id = c.type_id)
                   from duty_companions c
                   join duty_types t on t.id = c.type_id
                   left join duty_people p on p.id = c.person_id
                   where c.deleted_at is null and c.date between %s and %s
                     and (%s::uuid is null or c.person_id = %s::uuid)""",
                (today - timedelta(days=30), today + timedelta(days=180), person_id, person_id),
            )
        ).fetchall()
        tasks = await (
            await conn.execute(
                """select k.id, k.date, k.start_time, k.duration_min, k.title, k.notes, p.name
                   from duty_tasks k left join duty_people p on p.id = k.person_id
                   where k.deleted_at is null and k.date between %s and %s
                     and (%s::uuid is null and k.person_id is not null or k.person_id = %s::uuid)""",
                (today - timedelta(days=30), today + timedelta(days=180), person_id, person_id),
            )
        ).fetchall()
        # Schul- und Kurstage nur im persönlichen Link; im Stundenplan nicht mehr gefundene Tage (missing_since) fehlen
        school = (
            await (
                await conn.execute(
                    """select id, from_date, notes from duty_absences
                       where deleted_at is null and missing_since is null and kind = 'schule'
                         and from_date = to_date and person_id = %s and from_date between %s and %s""",
                    (person_id, today - timedelta(days=30), today + timedelta(days=180)),
                )
            ).fetchall()
            if person_id
            else []
        )
    shifts = []
    for a in school:
        shifts.append(
            {
                "id": f"schule-{a[0]}", "date": a[1], "start_time": None, "duration_min": 0, "all_day": True, "category": "SCHULE",
                "type_name": school_title(a[2]), "description": None, "notes": None, "person_name": None, "with_person": False,
            }
        )
    for r in comp:
        if not r[14] or not _in_range(r[1], r[12], r[13]):
            continue
        what = f"{r[8]} · {r[4]}" if r[8] and str(r[8]).strip() else r[4]
        for i, (start, duration) in enumerate(effective_blocks(r[2], r[3], r[9], r[10], r[11], r[1])):
            base = f"{r[16]}-begleitung-{r[0]}" if r[16] else str(r[0])
            shifts.append(
                {
                    "id": base if i == 0 else f"{base}-{i}", "date": r[1], "start_time": start, "duration_min": duration,
                    "type_name": f"Begleitung {what}" + (f" mit {r[17]}" if r[17] else ""),
                    "description": r[5], "notes": r[6], "person_name": r[7], "with_person": person_id is None, "tentative": r[15],
                }
            )
    for k in tasks:
        shifts.append(
            {
                "id": str(k[0]), "date": k[1], "start_time": k[2], "duration_min": k[3] or 60, "all_day": not k[2],
                "type_name": k[4], "description": None, "notes": k[5], "person_name": k[6], "with_person": person_id is None,
            }
        )
    for r in rows:
        # wie im Plan: ausserhalb des Saisonfensters (oder inaktiv) gibt es den Dienst nicht
        if not r[14] or not _in_range(r[1], r[12], r[13]):
            continue
        # Dienst mit Lücke = mehrere Termine (eigene UID je Block)
        for i, (start, duration) in enumerate(effective_blocks(r[2], r[3], r[9], r[10], r[11], r[1])):
            shifts.append(
                {
                    "id": str(r[0]) if i == 0 else f"{r[0]}-{i}", "date": r[1], "start_time": start, "duration_min": duration,
                    "type_name": f"{r[8]} · {r[4]}" if r[8] and str(r[8]).strip() else r[4],
                    "description": r[5], "notes": r[6], "person_name": r[7], "with_person": person_id is None, "tentative": r[15],
                }
            )
    shifts.sort(key=lambda s: (s["date"], "" if s.get("all_day") else str(s["start_time"])))
    name = f"Dienste {person_name}" if person_name else "Dienste Riedackerhof"
    scope = "person" if person_id else "alle"
    return Response(content=build_ics(name, shifts, datetime.utcnow(), scope), media_type="text/calendar; charset=utf-8")
