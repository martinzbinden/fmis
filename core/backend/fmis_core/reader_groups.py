"""Gespeicherte Lesungen («Gruppen») des APR600 für die Erfassungsformulare abrufen: «Neuste lesen» und «Gruppe lesen».

Ohne Datenbank und ohne FastAPI, damit es mit dem falschen Gerät (tools/apr600_fake.py) testbar ist
(test_reader_groups.py). Die Endpunkte stehen in reader_scan.py. Geschrieben wird nichts, das Formular entscheidet.
Jede Lesung sieht aus wie ein Live-Ereignis des Scans ({tag, ear_tag}), damit das Frontend sie gleich behandelt.
"""

from __future__ import annotations

from .agrident import ReaderConnection, parse_pool_list, parse_pool_records, reader_tag_candidates

# «Neuste lesen»: so viele Lesungen vom Ende der letzten Gruppe (wie FETCH_RECENT_MAX der Milchwägung)
RECENT_MAX = 12
# so viele Gruppen auf einmal (wie FETCH_GROUPS_MAX der Milchwägung)
GROUPS_MAX = 20
GROUP_TIMEOUT_S = 30.0


def tag_event(long_tag: str) -> dict:
    """Lesung wie im Live-Scan: Rohform und anzeigbare Ohrmarke."""
    ear_tag, _core = reader_tag_candidates(long_tag)
    return {"tag": long_tag, "ear_tag": ear_tag}


def group_head(g: dict) -> dict:
    return {"group_id": g["group_id"], "name": g["name"], "count": g["count"]}


def last_filled(groups: list[dict]) -> dict | None:
    """Letzte (= neueste) Gruppe mit mindestens einer Lesung."""
    return next((g for g in reversed(groups) if g["count"]), None)


def unique_tags(raw: str) -> list[str]:
    """Ohrmarken einer Gruppe in Gerätereihenfolge, jede einmal (erste Lesung zählt)."""
    return list(dict.fromkeys(tag for tag, _time in parse_pool_records(raw)))


def recent_tags(raw: str) -> list[str]:
    """Ohrmarken der letzten RECENT_MAX Lesungen, jede einmal. Hier zählt die letzte Lesung eines Tiers: Masken für ein
    einzelnes Tier nehmen den letzten Eintrag, und der muss das zuletzt gelesene Tier sein."""
    newest_first = [tag for tag, _time in reversed(parse_pool_records(raw)[-RECENT_MAX:])]
    return list(dict.fromkeys(newest_first))[::-1]


def wanted_ids(group_ids: list[str]) -> list[str]:
    return list(dict.fromkeys(g.strip() for g in group_ids if g.strip()))


async def read_groups(conn: ReaderConnection) -> list[dict]:
    """Gruppen in Gerätereihenfolge (die letzte ist die neueste), auch leere."""
    return [group_head(g) for g in parse_pool_list(await conn.send_command("XGGROUPS"))]


async def read_recent(conn: ReaderConnection) -> dict:
    """Die letzten RECENT_MAX Lesungen der letzten Gruppe mit Inhalt; ohne solche Gruppe {group: None, tags: []}."""
    last = last_filled(await read_groups(conn))
    if last is None:
        return {"group": None, "tags": []}
    raw = await conn.send_command("XGGROUP", last["group_id"], timeout=GROUP_TIMEOUT_S)
    return {"group": last, "tags": [tag_event(t) for t in recent_tags(raw)]}


async def read_group_tags(conn: ReaderConnection, group_ids: list[str]) -> dict:
    """Gewählte Gruppen ganz, in Gerätereihenfolge; `missing`: Kennungen, die es am Gerät nicht mehr gibt."""
    chosen = set(group_ids)
    out: list[dict] = []
    for g in await read_groups(conn):
        if g["group_id"] not in chosen:
            continue
        # leere Gruppe nicht abfragen; unbekannte Anzahl (None) schon
        raw = "" if g["count"] == 0 else await conn.send_command("XGGROUP", g["group_id"], timeout=GROUP_TIMEOUT_S)
        out.append({"group_id": g["group_id"], "name": g["name"], "tags": [tag_event(t) for t in unique_tags(raw)]})
    found = {g["group_id"] for g in out}
    return {"groups": out, "missing": [g for g in group_ids if g not in found]}
