"""Testdaten für die lokale Instanz — nur mit DEV_SEED=true (nie auf dem Server).

Ein «Testbetrieb» mit sechs erfundenen Parzellen und Kulturen 2021 bis 2026
(dazu eine geplante Kultur 2027), damit sich Fruchtfolge, ÖLN-Prüfung nach KIP
und Vorfruchtwerte durchspielen lassen. Einige Folgen verletzen die
Anbaupausen absichtlich (Hafer, Kartoffeln, Raps, Weizen–Dinkel).
Für die Monatsansicht haben einige Zeilen Saat-/Erntedaten (teils nur die Saat),
und eine Planung liegt in einem schon importierten Jahr (überholt, mit Schloss).

Läuft nur, wenn es noch keinen Betrieb «Testbetrieb» gibt, und schreibt nur
eigene Zeilen. Ohne Geometrie: die Karte bleibt leer.
"""

import uuid
from datetime import date

from psycopg_pool import AsyncConnectionPool

FARM = "Testbetrieb"

# (Flurname, Fläche in Aren, {Jahr: (Code, Kultur)}); Codes 500–599 = offene Ackerfläche, 601 Kunstwiese
PARCELS: list[tuple[str, int, dict[int, tuple[str, str]]]] = [
    ("Test Acker 1", 180, {2021: ("521", "Silo- und Grünmais"), 2022: ("513", "Winterweizen"), 2023: ("504", "Hafer"), 2024: ("502", "Wintergerste"), 2025: ("504", "Hafer"), 2026: ("601", "Kunstwiesen (ohne Weiden)")}),
    ("Test Acker 2", 150, {2021: ("601", "Kunstwiesen (ohne Weiden)"), 2022: ("601", "Kunstwiesen (ohne Weiden)"), 2023: ("601", "Kunstwiesen (ohne Weiden)"), 2024: ("524", "Kartoffeln"), 2025: ("513", "Winterweizen"), 2026: ("524", "Kartoffeln")}),
    ("Test Acker 3", 210, {2021: ("527", "Winterraps zur Speiseölgewinnung"), 2022: ("513", "Winterweizen"), 2023: ("527", "Winterraps zur Speiseölgewinnung"), 2024: ("521", "Silo- und Grünmais"), 2025: ("521", "Silo- und Grünmais"), 2026: ("513", "Winterweizen")}),
    ("Test Acker 4", 120, {2022: ("513", "Winterweizen"), 2023: ("516", "Dinkel"), 2024: ("502", "Wintergerste"), 2025: ("522", "Körnermais"), 2026: ("531", "Sonnenblumen zur Speiseölgewinnung")}),
    ("Test Acker 5", 160, {2022: ("522", "Zuckerrüben"), 2023: ("513", "Winterweizen"), 2024: ("601", "Kunstwiesen (ohne Weiden)"), 2025: ("601", "Kunstwiesen (ohne Weiden)"), 2026: ("601", "Kunstwiesen (ohne Weiden)")}),
    ("Test Wiese", 300, {y: ("613", "Übrige Dauerwiesen (ohne Weiden)") for y in range(2021, 2027)}),
]
# geplant (source 'plan'): Hafer nach Kunstwiese auf Acker 1; Körnermais 2026 auf Acker 4 ist überholt,
# weil 2026 schon importiert ist (der Import gilt)
PLANNED = [("Test Acker 1", 2027, "504", "Hafer"), ("Test Acker 4", 2026, "522", "Körnermais")]
# Saat/Ernte (Flurname, Jahr) → (Saat, Ernte); None = nicht erfasst
DATES: dict[tuple[str, int], tuple[date | None, date | None]] = {
    ("Test Acker 1", 2025): (date(2025, 3, 20), date(2025, 7, 25)),
    ("Test Acker 2", 2026): (date(2026, 4, 10), None),
    ("Test Acker 3", 2026): (date(2025, 10, 14), date(2026, 7, 18)),
    ("Test Acker 4", 2026): (date(2026, 4, 22), date(2026, 9, 15)),
}


def _id() -> str:
    return str(uuid.uuid4())


async def seed_if_empty(pool: AsyncConnectionPool) -> int:
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from farms where name = %s and deleted_at is null", (FARM,))
        if (await cur.fetchone())[0] > 0:
            return 0
        farm = _id()
        await conn.execute("insert into farms (id, name) values (%s, %s)", (farm, FARM))
        lineages: dict[str, tuple[str, int]] = {}
        rows = 0
        for name, area, years in PARCELS:
            lineage = _id()
            lineages[name] = (lineage, area)
            for jahr, (code, kultur) in years.items():
                start, end = DATES.get((name, jahr), (None, None))
                await conn.execute(
                    "insert into field_declarations (id, farm_id, lineage_id, jahr, sequence_in_year, kultur_code, kultur_name_de, flurname, area_a, source, start_date, end_date)"
                    " values (%s, %s, %s, %s, 1, %s, %s, %s, %s, 'import', %s, %s)",
                    (_id(), farm, lineage, jahr, code, kultur, name, area, start, end),
                )
                rows += 1
        for name, jahr, code, kultur in PLANNED:
            lineage, area = lineages[name]
            await conn.execute(
                "insert into field_declarations (id, farm_id, lineage_id, jahr, sequence_in_year, kultur_code, kultur_name_de, flurname, area_a, source)"
                " values (%s, %s, %s, %s, 1, %s, %s, %s, %s, 'plan')",
                (_id(), farm, lineage, jahr, code, kultur, name, area),
            )
            rows += 1
        return rows
