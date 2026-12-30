"""Futterlager-Bestand per Stichtag (lager_bestand.py) und Zugang zum Export (inventar_export.py). Erfundene Daten.

`python -m unittest modules.wiesenjournal.backend.app.test_lager_bestand`; der Zugangstest braucht FastAPI (Backend-Image).
Dieselbe testdaten/lager_inventar.json rechnet frontend/src/agff/fmis/lagerInventar.test.ts mit dem TypeScript der App."""

import copy
import json
import unittest
from datetime import date
from pathlib import Path

from .lager_bestand import inventar, rechnen

DATEN = json.loads((Path(__file__).parent / "testdaten" / "lager_inventar.json").read_text())
STICHTAG = date(2026, 12, 31)


def leer(**k):
    return {"lagerorte": [], "usage_entries": [], "stock_entnahmen": [], "futtermittel": [], **k}


class BestandTest(unittest.TestCase):
    def pruefen(self, soll, stichtag=None):
        ist = {o.id: o.bestand for o in rechnen(DATEN, stichtag).orte}
        self.assertEqual(ist.keys(), soll.keys())
        for k, v in soll.items():
            self.assertAlmostEqual(ist[k], v, places=6, msg=k)

    def test_wie_lagerUebersicht_ohne_stichtag(self):
        self.pruefen(DATEN["soll_ohne_stichtag"])

    def test_stichtag(self):
        # o1 ohne Entnahme e7 (700), o3 ohne Schnitt h13 (200), o6 erst nach dem Stichtag geleert (880)
        self.pruefen({"o1": 5146, "o2": 8256, "o3": 7100, "o5": -100, "o6": 880}, STICHTAG)
        # am Tag des Schnitts zählt er, am Tag davor nicht
        self.assertEqual({o.id: o.bestand for o in rechnen(DATEN, date(2026, 6, 1)).orte}["o1"], 4800)
        self.assertEqual({o.id: o.bestand for o in rechnen(DATEN, date(2026, 5, 31)).orte}["o1"], 0)

    def test_positionen(self):
        pos, _ = inventar(DATEN, STICHTAG)
        self.assertEqual([p["art"] for p in pos], ["duerrfutter_belueftet", "duerrfutter_unbelueftet", "silage"])
        bel, unbel, silage = pos
        # o1: Zugänge 5856 belüftet, 1200 unbelüftet; o2: 600 belüftet (umgelagert), 4656 unbelüftet, 2800 Silage; o6 ganz
        self.assertAlmostEqual(bel["kg_ts"], 5146 * 5856 / 7056 + 8256 * 600 / 8056 + 880, delta=0.2)
        self.assertAlmostEqual(unbel["kg_ts"], 5146 * 1200 / 7056 + 8256 * 4656 / 8056, delta=0.2)
        self.assertAlmostEqual(silage["kg_ts"], 8256 * 2800 / 8056 + 7100 - 100, delta=0.2)
        # Silage überall 40 % (h5 ohne TS: Vorgabe 40)
        self.assertAlmostEqual(silage["kg_fs_ernte"], silage["kg_ts"] / 0.4, delta=0.5)
        self.assertAlmostEqual(silage["menge"], silage["kg_fs_ernte"] / 100, delta=0.01)
        self.assertIsNone(silage["ts_pct_menge"])
        self.assertEqual(bel["details"][-1], {"lagerort": "Remise", "kg_ts": 880.0, "kg_fs_ernte": 1000.0})
        self.assertTrue(any("40 % TS" in h for h in silage["hinweise"]))
        # Dürrfutter lagertrocken mit 88 %, auch wenn es mit 60 % eingeführt wurde
        for p in (bel, unbel):
            self.assertEqual(p["ts_pct_menge"], 88)
            self.assertAlmostEqual(p["menge"], p["kg_ts"] / 0.88 / 100, delta=0.01)
        self.assertGreater(bel["kg_fs_ernte"] / 100, bel["menge"] * 1.2)
        for p in pos:
            self.assertEqual((p["einheit"], p["preis"]), ("dt", None))
            self.assertIsInstance(p["menge"], float)
        # nichts geht verloren: Summe der Arten = Summe der Orte
        self.assertAlmostEqual(sum(p["kg_ts"] for p in pos), 5146 + 8256 + 7100 - 100 + 880, delta=0.5)

    def test_warnungen(self):
        text = "\n".join(inventar(DATEN, STICHTAG)[1])
        for erwartet in (
            "Box: Bestand negativ (-100 kg TS)",
            "Fahrsilo: 1 Schnitt(e) ohne Gewicht",
            "Ballenlager: 1 Entnahme(n) ohne kg oder TS",
            "Heustock: 1 Schnitt(e) mit mehr verteilt",
            "Ballenlager: 200 kg TS Zugänge ohne Futterart",
            "Remise: «Lager ist leer» ist auf 2027-01-02",
            "1 Entnahme(n) ohne Lagerort nicht abgezogen (90 kg TS)",
            "1 Zuordnung(en) zu einem gelöschten Lagerort",
            "1 Schnitt(e) 2026 ohne Lagerort nicht gezählt (850 kg TS)",
            "1 Entnahme(n) reichen über den Stichtag",
        ):
            self.assertIn(erwartet, text)

    def test_umlagern_ohne_ursprung_nimmt_mischung_des_quellorts(self):
        d = copy.deepcopy(DATEN)
        d["stock_entnahmen"] = [e for e in d["stock_entnahmen"] if e["id"] == "u1"]
        d["stock_entnahmen"][0].update(chargen=None, ts_pct=80)
        o2 = next(o for o in rechnen(d, STICHTAG).orte if o.id == "o2")
        um = o2.zugaenge[-3:]  # 800 kg TS nach h2 4800, h3 1200, h12 1056
        self.assertEqual([z.typ for z in um], ["duerrfutter_bel", "duerrfutter_unbel", "duerrfutter_bel"])
        self.assertAlmostEqual(um[1].kg_ts, 800 * 1200 / 7056)
        self.assertEqual({z.ts_pct for z in um}, {80.0})

    def test_ohne_art_und_ohne_orte(self):
        ort = {"id": "x", "name": "Silo", "leer_seit": None, "aktiv": True, "sort_order": 0}
        gras = next(u for u in DATEN["usage_entries"] if u["id"] == "h11")
        gras = {**gras, "ernte": {"ts_pct": 20, "lager": [{"ort": "x", "menge": None}]}}
        pos, warn = inventar(leer(lagerorte=[ort], usage_entries=[gras]), STICHTAG)
        self.assertEqual([p["menge"] for p in pos], [0, 0, 0])
        self.assertIn("200 kg TS keiner Futterart zuzuordnen", warn[0])
        pos, warn = inventar(leer(), STICHTAG)
        self.assertEqual((len(pos), warn), (3, ["Keine Lagerorte erfasst."]))


class InventurTest(unittest.TestCase):
    ORT = {"id": "x", "name": "Heustock", "leer_seit": None, "aktiv": True, "sort_order": 0}

    @staticmethod
    def inv(datum, kg, art="duerrfutter_belueftet", **k):
        return {"id": f"{datum}{art}", "lagerort_id": "x", "datum": datum, "art": art, "kg_ts": kg, "ts_pct": None, **k}

    @staticmethod
    def entnahme(bis, kg, **k):
        return {"id": bis, "bis": bis, "tage": 1, "kg": kg, "bezug": "ts", "lagerort_id": "x", **k}

    def bestand(self, stichtag, ort=None, **k):
        r = rechnen(leer(lagerorte=[{**self.ORT, **(ort or {})}], **k), date.fromisoformat(stichtag) if stichtag else None)
        return r.orte[0].bestand

    def test_gemeinsame_testdaten(self):
        d = {**DATEN, "lager_inventuren": DATEN["inventur"]["lager_inventuren"]}
        for stichtag, soll in ((None, "soll_ohne_stichtag"), (STICHTAG, "soll_stichtag")):
            ist = {o.id: o.bestand for o in rechnen(d, stichtag).orte}
            self.assertEqual(ist.keys(), DATEN["inventur"][soll].keys())
            for k, v in DATEN["inventur"][soll].items():
                self.assertAlmostEqual(ist[k], v, places=6, msg=f"{soll} {k}")

    def test_vor_und_nach_stichtag_und_mehrere(self):
        k = {"lager_inventuren": [self.inv("2027-12-31", 900), self.inv("2026-12-31", 5000)], "stock_entnahmen": [
            self.entnahme("2026-12-31", 50), self.entnahme("2027-01-15", 200), self.entnahme("2028-01-02", 30)]}
        for stichtag, soll in (("2026-12-30", 0), ("2026-12-31", 5000), ("2027-01-15", 4800), ("2027-12-30", 4800), ("2027-12-31", 900), (None, 870)):
            self.assertEqual(self.bestand(stichtag, **k), soll, stichtag)

    def test_leer_seit(self):
        k = {"lager_inventuren": [self.inv("2026-12-31", 5000)]}
        self.assertEqual(self.bestand("2026-12-31", {"leer_seit": "2026-12-31"}, **k), 5000)
        self.assertEqual(self.bestand("2027-02-01", {"leer_seit": "2027-01-20"}, **k), 0)
        self.assertEqual(self.bestand("2027-01-10", {"leer_seit": "2027-01-20"}, **k), 5000)

    def test_werte_wie_aus_der_datenbank(self):
        import uuid
        from datetime import datetime, timezone
        from decimal import Decimal

        ort = uuid.uuid4()
        zeilen = [
            {"id": uuid.uuid4(), "lagerort_id": ort, "datum": date(2026, 12, 31), "art": "silage", "kg_ts": Decimal(kg), "ts_pct": Decimal("35"),
             "updated_at": datetime(2026, 12, 31, std, tzinfo=timezone.utc), "deleted_at": None}
            for kg, std in (("700", 12), ("650", 9))
        ]
        pos, warn = inventar(leer(lagerorte=[{**self.ORT, "id": ort}], lager_inventuren=zeilen), STICHTAG)
        self.assertEqual((pos[2]["kg_ts"], pos[2]["menge"], warn), (700, 20, []))

    def test_export_arten_und_hinweis(self):
        d = leer(
            lagerorte=[self.ORT],
            lager_inventuren=[self.inv("2026-12-31", 8800), self.inv("2026-12-31", 1760, "duerrfutter_unbelueftet"), self.inv("2026-12-31", 0, "silage")],
            # vor der Inventur, ohne Ort: über den gemessenen Bestand sagt das nichts mehr
            usage_entries=[u for u in DATEN["usage_entries"] if u["id"] == "h9"],
            stock_entnahmen=[self.entnahme("2026-11-01", 10, lagerort_id=None)],
        )
        (bel, unbel, silage), warn = inventar(d, STICHTAG)
        self.assertEqual((bel["menge"], unbel["menge"], silage["menge"]), (100, 20, 0))
        self.assertIn("Heustock: gerechnet ab Inventur vom 2026-12-31 (8'800 kg TS).", bel["hinweise"])
        self.assertEqual(warn, [])

    def test_umlagern_traegt_art_der_inventur(self):
        d = leer(
            lagerorte=[self.ORT, {**self.ORT, "id": "y", "name": "Ballenlager"}],
            lager_inventuren=[self.inv("2026-10-01", 1000, "silage", ts_pct=35)],
            stock_entnahmen=[self.entnahme("2026-11-01", 400, art="umgelagert", chargen=None, ziel_lagerort_id="y")],
        )
        silage = inventar(d, STICHTAG)[0][2]
        self.assertEqual([(x["lagerort"], x["kg_ts"]) for x in silage["details"]], [("Ballenlager", 400), ("Heustock", 600)])
        self.assertAlmostEqual(silage["menge"], 1000 / 0.35 / 100, delta=0.02)


try:
    from . import inventar_export as export
except ImportError as exc:  # nur ohne die Pakete des Backends
    if (exc.name or "").split(".")[0] not in ("fastapi", "psycopg", "psycopg_pool", "pydantic", "jwt"):
        raise
    export = None


@unittest.skipIf(export is None, "FastAPI nicht installiert")
class ZugangTest(unittest.TestCase):
    TOKEN = "nur-ein-test"

    def setUp(self):
        from fastapi import FastAPI
        from unittest import mock

        async def laden():
            return DATEN

        self.app = FastAPI()
        self.app.include_router(export.router, prefix="/wiesenjournal")
        for name, wert in (
            ("TOKEN", self.TOKEN), ("NETZE", export.regeln.netze_lesen("192.168.0.0/24,172.20.0.0/16")),
            ("daten_laden", laden), ("_von_traefik", lambda ip: ip == "172.20.0.30"),
        ):
            p = mock.patch.object(export, name, wert)
            p.start()
            self.addCleanup(p.stop)

    def holen(self, query="stichtag=2026-12-31", peer="192.168.0.9", token=TOKEN, xff=()):
        """Eine Anfrage direkt über ASGI (ohne Test-Client, der ist nicht im Image)."""
        import asyncio

        kopf = [(b"x-forwarded-for", x.encode()) for x in xff]
        if token is not None:
            kopf.append((b"authorization", f"Bearer {token}".encode()))
        scope = {
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET", "scheme": "http",
            "path": "/wiesenjournal/reports/inventar", "raw_path": b"", "root_path": "", "query_string": query.encode(),
            "headers": kopf, "client": (peer, 1), "server": ("test", 80),
        }
        aus = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(m):
            aus.append(m)

        asyncio.run(self.app(scope, receive, send))
        return aus[0]["status"], json.loads(b"".join(m.get("body", b"") for m in aus[1:]))

    def test_antwort(self):
        status, r = self.holen()
        self.assertEqual(status, 200)
        self.assertEqual((r["quelle"], r["format"], r["stichtag"]), ("fmis-wiesenjournal", 1, "2026-12-31"))
        self.assertRegex(r["erstellt"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0[12]:00$")
        self.assertEqual(len(r["positionen"]), 3)

    def test_ausgeschaltet(self):
        export.TOKEN = ""
        self.assertEqual(self.holen()[0], 404)
        self.assertEqual(self.holen(token="")[0], 404)

    def test_token(self):
        for t in (None, "", "falsch", self.TOKEN + "x", "ä"):
            self.assertEqual(self.holen(token=t)[0], 401, t)

    def test_stichtag(self):
        for q in ("", "stichtag=", "stichtag=31.12.2026", "stichtag=20261231", "stichtag=2026-02-30"):
            self.assertEqual(self.holen(q)[0], 400, q)

    def test_netz(self):
        self.assertEqual(self.holen(peer="203.0.113.5")[0], 403)
        self.assertEqual(self.holen(peer="203.0.113.5", xff=["192.168.0.9"])[0], 403)
        self.assertEqual(self.holen(peer="172.20.0.19")[0], 200)
        t = "172.20.0.30"
        self.assertEqual(self.holen(peer=t, xff=["192.168.0.9"])[0], 200)
        self.assertEqual(self.holen(peer=t, xff=["192.168.0.9, 203.0.113.5"])[0], 403)
        self.assertEqual(self.holen(peer=t, xff=["192.168.0.9", "203.0.113.5"])[0], 403)
        # Traefik selbst liegt im freigegebenen Netz: ohne Adresse des Aufrufers kein Zugang
        self.assertEqual(self.holen(peer=t)[0], 403)


if __name__ == "__main__":
    unittest.main()
