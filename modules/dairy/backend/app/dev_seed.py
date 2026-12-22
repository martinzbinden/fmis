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

Dazu vier Rinder ohne Abkalbung für «Rinder messen» und das Kartenfeld «Gewicht»:
mit Geburtsgewicht und Messband, mit zwei Messungen, ungemessen, und belegt mit
Waage; ein fünftes ist ein Kalb.
"""

import uuid
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from psycopg_pool import AsyncConnectionPool

# Schafe: CH113 + 8 Ziffern + Prüfziffer; Tierschlüssel CH9999…, Nummern ab 0901
# (die Testtiere des Mastplaners nutzen CH9999 mit tiefen Nummern)
TAG_PREFIX = "CH1139999"
NOTE = "Testdaten (lokal)"
# (Farbe, Schwanzlänge cm) der Test-Lämmer; None = nicht erfasst
SEED_COLOR_TAIL = [("weiss", 22.5), (None, None), ("schwarz", 24.0), ("braunweiss", None)]


def _id() -> str:
    return str(uuid.uuid4())


def _tag(n: int) -> str:
    return f"{TAG_PREFIX}{n:04d}0"


def _key(n: int) -> str:
    return f"CH9999{n:04d}"


async def seed_if_empty(pool: AsyncConnectionPool) -> int:
    await seed_tank_if_empty(pool)
    return await _seed_lambs(pool) + await seed_weighings_if_empty(pool)


async def seed_tank_if_empty(pool: AsyncConnectionPool) -> int:
    """Milch-Cockpit (Seite «Milch»): eine Woche Milchmeldungen mit einer Tankleerung, teils ohne Anmeldung."""
    zone = ZoneInfo("Europe/Zurich")
    now = datetime.now(zone)
    # (vor Tagen, Uhrzeit, Art, gesamt, Tank, Bezug, Zweck, abgegeben, Name, Quelle, Notiz)
    events = [
        (6, time(18, 30), "gemolken", 98.0, 92.0, None, None, None, "Test Eins", "app", None),
        (5, time(18, 20), "gemolken", 101.5, 97.5, None, None, None, "Test Zwei", "public", "Eine Kuh separat gemolken"),
        (4, time(9, 0), "bezug", None, None, 4.5, "haushalt", None, "Test Drei", "public", None),
        (3, time(8, 15), "leerung", None, None, None, None, 183.0, "Test Eins", "app", None),
        (3, time(18, 40), "gemolken", 96.0, 90.0, None, None, None, "Test Eins", "app", None),
        (2, time(18, 25), "gemolken", 99.0, 95.0, None, None, None, "Test Zwei", "public", "Waage zeigte zuerst 0\nneu gestartet"),
        (1, time(17, 0), "bezug", None, None, 8.0, "aufzucht", None, "Test Eins", "app", None),
        (1, time(18, 30), "gemolken", 97.5, 91.0, None, None, None, "Test Drei", "public", None),
    ]
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from milk_tank_events")
        if (await cur.fetchone())[0] > 0:
            return 0
        for days, at, kind, total, tank, withdrawn, purpose, delivered, name, source, note in events:
            day = now.date() - timedelta(days=days)
            when = datetime.combine(day, at, zone)
            await conn.execute(
                "insert into milk_tank_events (id, event_date, occurred_at, kind, total_kg, tank_kg, withdrawn_kg, purpose, delivered_kg,"
                " reporter_name, reporter_email, source, notes, created_at)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (_id(), day, when, kind, total, tank, withdrawn, purpose, delivered, name, "test@example.com" if source == "app" else None, source, note, when),
            )
        return len(events)


async def _seed_lambs(pool: AsyncConnectionPool) -> int:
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
                # Farbe und Schwanzlänge (TVD-Geburtsmeldung, schema/0042): teils erfasst, teils leer (= weiss)
                color, tail = SEED_COLOR_TAIL[(i + j) % len(SEED_COLOR_TAIL)]
                await conn.execute(
                    "insert into birth_offspring (id, birth_id, ear_tag, animal_key, sex, birth_weight_kg, import_key, color, tail_length_cm)"
                    " values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (_id(), birth, _tag(n) if tagged else None, key, sex, 4.0, f"{birth_key}|{key or f'#{j}'}", color, tail),
                )
        return created


async def seed_weighings_if_empty(pool: AsyncConnectionPool) -> int:
    """Zwölf Einzelgeburten vor 35 Tagen mit Wägungen von heute (Liste «Wägungen» bei Jungtiere → Wägen):
    teils mit Geburtsgewicht, teils ohne (geschätzt nach Median gleicher Klasse bzw. aller), eines mit früherer
    Wägung. Nummern ab 0950, Laufnummern 95x; läuft nur, wenn es das erste Tier noch nicht gibt."""
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from animals where ear_tag = %s", (_tag(950),))
        if (await cur.fetchone())[0] > 0:
            return 0
        today = date.today()
        birth_day = today - timedelta(days=35)
        # Geschlecht wechselt (gerade = w); Geburtsgewicht None = nicht erfasst
        birth_kg = [4.2, 4.5, 3.9, 4.6, 4.4, None, 4.0, 4.8, 4.1, 4.3, None, None]
        today_kg = [16.8, 17.5, 14.2, 18.0, 15.1, 15.6, 13.9, 19.2, 14.8, 16.0, 15.4, 17.1]
        n = 949
        created = 0
        for i, (bkg, kg) in enumerate(zip(birth_kg, today_kg)):
            sex = "w" if i % 2 == 0 else "m"
            dam, birth, lamb, off = _id(), _id(), _id(), _id()
            n += 1
            dam_n = n
            await conn.execute(
                "insert into animals (id, ear_tag, lauf_nr, birth_date, sex, status, notes) values (%s, %s, %s, %s, 'w', 'aktiv', %s)",
                (dam, _tag(dam_n), f"95{i:02d}", date(today.year - 4, 3, 1 + i), NOTE),
            )
            n += 1
            key = _key(n)
            await conn.execute(
                "insert into animals (id, ear_tag, birth_date, sex, status, notes) values (%s, %s, %s, %s, 'aktiv', %s)",
                (lamb, _tag(n), birth_day, sex, NOTE),
            )
            birth_key = f"{_key(dam_n)}|{birth_day.isoformat()}"
            await conn.execute(
                "insert into births (id, dam_id, birth_date, parity, source, import_key, notes) values (%s, %s, %s, 1, 'manual', %s, %s)",
                (birth, dam, birth_day, birth_key, NOTE),
            )
            await conn.execute(
                "insert into birth_offspring (id, birth_id, ear_tag, animal_key, sex, birth_weight_kg, import_key) values (%s, %s, %s, %s, %s, %s, %s)",
                (off, birth, _tag(n), key, sex, bkg, f"{birth_key}|{key}"),
            )
            await conn.execute(
                "insert into animal_weights (id, animal_id, offspring_id, weigh_date, weight_kg, notes) values (%s, %s, %s, %s, %s, 'Testdaten (lokal)')",
                (_id(), lamb, off, today, kg),
            )
            if i == 5:  # ohne Geburtsgewicht, aber mit früherer Wägung
                await conn.execute(
                    "insert into animal_weights (id, animal_id, offspring_id, weigh_date, weight_kg, notes) values (%s, %s, %s, %s, 8.0, 'Testdaten (lokal)')",
                    (_id(), lamb, off, today - timedelta(days=14)),
                )
            # frühere Wägungen (Alter 14 und 28 Tage) für Verlaufsgrafik und Ampel: gute, mittlere, tiefe Zunahmen
            earlier = {0: (9.0, 13.5), 1: (7.0, 11.0), 2: (6.0, 9.5), 3: (6.0, 10.0), 6: (7.5, 10.5)}.get(i)
            if earlier:
                for days_ago, ekg in zip((21, 7), earlier):
                    await conn.execute(
                        "insert into animal_weights (id, animal_id, offspring_id, weigh_date, weight_kg, notes) values (%s, %s, %s, %s, %s, 'Testdaten (lokal)')",
                        (_id(), lamb, off, today - timedelta(days=days_ago), ekg),
                    )
            created += 2
        return created


# Rindvieh: CH120 + 9 Ziffern; Testnummern CH1209999…
CATTLE_PREFIX = "CH1209999"


async def seed_cattle_if_empty(pool: AsyncConnectionPool) -> int:
    await seed_tank_if_empty(pool)
    return await _seed_cows(pool) + await _seed_heifers(pool)


def _girth_kg(cm: float) -> float:
    """Lebendgewicht aus dem Brustumfang wie in der App (lib/carcassValue.ts girthToLiveKg)."""
    return round(102.7 - 2.875 * cm + 0.02689 * cm * cm)


async def _seed_heifers(pool: AsyncConnectionPool) -> int:
    async with pool.connection() as conn:
        cur = await conn.execute("select count(*) from animals where ear_tag = %s", (f"{CATTLE_PREFIX}09110",))
        if (await cur.fetchone())[0] > 0:
            return 0
        today = date.today()
        # (Laufnummer, Alter in Tagen, Geburtsgewicht, Messband: (vor Tagen, cm), Waage: (vor Tagen, kg), belegt vor Tagen)
        heifers = [
            ("971", 430, 42.0, [(120, 148.0), (15, 162.0)], [], None),
            ("972", 500, None, [(90, 160.0)], [(8, 395.0)], None),
            ("973", 610, None, [], [], None),
            ("974", 660, None, [], [(30, 468.0)], 45),
            ("975", 150, 40.0, [(12, 112.0)], [], None),
        ]
        for i, (lauf, age, birth_kg, girths, scales, served) in enumerate(heifers):
            animal = _id()
            born = today - timedelta(days=age)
            await conn.execute(
                "insert into animals (id, ear_tag, lauf_nr, breed_code, birth_date, sex, status, notes) values (%s, %s, %s, 'HO', %s, 'w', 'aktiv', %s)",
                (animal, f"{CATTLE_PREFIX}{911 + i:04d}0", lauf, born, NOTE),
            )
            # Geburtsgewicht als Wägung am Geburtstag
            for day, kg in ([(born, birth_kg)] if birth_kg else []) + [(today - timedelta(days=d), kg) for d, kg in scales]:
                await conn.execute(
                    "insert into animal_weights (id, animal_id, weigh_date, weight_kg, notes) values (%s, %s, %s, %s, 'Waage')",
                    (_id(), animal, day, kg),
                )
            for days_ago, cm in girths:
                await conn.execute(
                    "insert into carcass_estimates (id, animal_id, estimate_date, kind, method, basis, weight_kg, girth_cm, notes) values (%s, %s, %s, 'gewicht', 'messband', 'lg', %s, %s, %s)",
                    (_id(), animal, today - timedelta(days=days_ago), _girth_kg(cm), cm, NOTE),
                )
            if served:
                await conn.execute(
                    "insert into matings (id, animal_id, service_date, kind, sire_name, source, notes) values (%s, %s, %s, 'kb', 'Teststier', 'manual', %s)",
                    (_id(), animal, today - timedelta(days=served), NOTE),
                )
        return len(heifers)


async def _seed_cows(pool: AsyncConnectionPool) -> int:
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
