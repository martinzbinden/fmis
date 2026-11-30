"""Testdaten für die lokale Instanz — nur mit DEV_SEED=true (nie auf dem Server).

Milchschafe (dairy_schafe): drei Auen mit einer Ablammung vor wenigen Tagen,
dazu saugende Lämmer mit Ohrmarke und eines ohne Ohrmarke — damit sich im
Dashboard der Filter «Zuletzt abgelammt» und «samt saugenden Lämmern» (Leiste
«Auswahl») durchspielen lassen. Alle Werte erfunden.

Läuft nur, wenn es die Test-Auen (Ohrmarken CH1139999…) noch nicht gibt, und
schreibt nur eigene Zeilen. Die Geburtsdaten zählen ab dem Tag der Anlage; für
frische Daten die Testtiere in der App löschen und den Backend-Container neu
starten.

Milchkühe (dairy): drei Kühe für den Fleischwert im Dashboard (Kartenfeld
«Geschätzter Fleischwert», aufgeklappt mit Herleitung): eine klassiert und
gewogen, eine mit Messband, eine ganz ohne Angaben (Annahme T3, Gewicht nach
Alter und Rasse). Ohrmarken CH1209999…, alle Werte erfunden.
"""

import uuid
from datetime import date, timedelta

from psycopg_pool import AsyncConnectionPool

# Schafe: CH113 + 8 Ziffern + Prüfziffer; Tierschlüssel CH9999…, Nummern ab 0901
# (die Testtiere des Mastplaners nutzen CH9999 mit tiefen Nummern)
TAG_PREFIX = "CH1139999"
NOTE = "Testdaten (lokal)"


def _id() -> str:
    return str(uuid.uuid4())


def _tag(n: int) -> str:
    return f"{TAG_PREFIX}{n:04d}0"


def _key(n: int) -> str:
    return f"CH9999{n:04d}"


async def seed_if_empty(pool: AsyncConnectionPool) -> int:
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from animals where ear_tag like %s", (TAG_PREFIX + "%",))
        if (await cur.fetchone())[0] > 0:
            return 0
        today = date.today()
        # (Laufnummer, Tage seit der Ablammung, Lämmer: (Geschlecht, mit Ohrmarke))
        dams = [
            ("991", 3, [("w", True), ("m", True), ("m", False)]),
            ("992", 6, [("w", True)]),
            ("993", 10, [("m", True), ("w", True)]),
        ]
        n = 900
        created = 0
        for i, (lauf, days, lambs) in enumerate(dams):
            n += 1
            dam = _id()
            await conn.execute(
                "insert into animals (id, ear_tag, lauf_nr, birth_date, sex, status, notes) values (%s, %s, %s, %s, 'w', 'aktiv', %s)",
                (dam, _tag(n), lauf, date(today.year - 4, 2, 10 + i), NOTE),
            )
            created += 1
            birth_day = today - timedelta(days=days)
            birth = _id()
            birth_key = f"{_key(n)}|{birth_day.isoformat()}"
            await conn.execute(
                "insert into births (id, dam_id, birth_date, parity, source, import_key, notes) values (%s, %s, %s, 1, 'manual', %s, %s)",
                (birth, dam, birth_day, birth_key, NOTE),
            )
            for j, (sex, tagged) in enumerate(lambs):
                key = None
                if tagged:
                    n += 1
                    key = _key(n)
                    await conn.execute(
                        "insert into animals (id, ear_tag, birth_date, sex, status, notes) values (%s, %s, %s, %s, 'aktiv', %s)",
                        (_id(), _tag(n), birth_day, sex, NOTE),
                    )
                    created += 1
                await conn.execute(
                    "insert into birth_offspring (id, birth_id, ear_tag, animal_key, sex, birth_weight_kg, import_key) values (%s, %s, %s, %s, %s, %s, %s)",
                    (_id(), birth, _tag(n) if tagged else None, key, sex, 4.0, f"{birth_key}|{key or f'#{j}'}"),
                )
        return created


# Rindvieh: CH120 + 9 Ziffern; Testnummern CH1209999…
CATTLE_PREFIX = "CH1209999"


async def seed_cattle_if_empty(pool: AsyncConnectionPool) -> int:
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from animals where ear_tag like %s", (CATTLE_PREFIX + "%",))
        if (await cur.fetchone())[0] > 0:
            return 0
        today = date.today()
        # (Laufnummer, Alter in Jahren, Gewicht: (Methode, kg bzw. Brustumfang cm) oder None, CH-TAX (Fleischigkeit, Fett) oder None)
        cows = [
            ("981", 6, ("waage", 655.0), ("H", 4)),
            ("982", 5, ("messband", 190.0), None),
            ("983", 4, None, None),
        ]
        for i, (lauf, years, weight, chtax) in enumerate(cows):
            cow = _id()
            await conn.execute(
                "insert into animals (id, ear_tag, lauf_nr, breed_code, birth_date, sex, status, notes) values (%s, %s, %s, 'HO', %s, 'w', 'aktiv', %s)",
                (cow, f"{CATTLE_PREFIX}{901 + i:04d}0", lauf, date(today.year - years, 3, 5 + i), NOTE),
            )
            if weight and weight[0] == "waage":
                await conn.execute(
                    "insert into animal_weights (id, animal_id, weigh_date, weight_kg, notes) values (%s, %s, %s, %s, 'Waage')",
                    (_id(), cow, today - timedelta(days=10), weight[1]),
                )
            elif weight:
                # Messband: Lebendgewicht aus dem Brustumfang wie im Dialog (lib/carcassValue.ts girthToLiveKg)
                cm = weight[1]
                live = round(102.7 - 2.875 * cm + 0.02689 * cm * cm, 1)
                await conn.execute(
                    "insert into carcass_estimates (id, animal_id, estimate_date, kind, method, basis, weight_kg, girth_cm, notes) values (%s, %s, %s, 'gewicht', 'messband', 'lg', %s, %s, %s)",
                    (_id(), cow, today - timedelta(days=20), live, cm, NOTE),
                )
            if chtax:
                await conn.execute(
                    "insert into carcass_estimates (id, animal_id, estimate_date, kind, fleshiness, fat_class, notes) values (%s, %s, %s, 'chtax', %s, %s, %s)",
                    (_id(), cow, today - timedelta(days=5), chtax[0], chtax[1], NOTE),
                )
        return len(cows)
