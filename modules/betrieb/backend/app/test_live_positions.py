"""Laufende Positionen (live_positions.py): Recht nötig, nur die letzte Position je Gerät, Verfall und Löschen beim
Stopp. Erfundene Daten. Läuft mit pytest oder `python -m unittest` (ohne Datenbank)."""

import asyncio
import unittest
from uuid import UUID

from fastapi import HTTPException

from core.backend.fmis_core.auth import CurrentUser
from . import live_positions as lp
from .live_positions import EXPIRE_S, LivePositions, PositionReport

DEV_A = UUID("00000000-0000-4000-8000-00000000000a")
DEV_B = UUID("00000000-0000-4000-8000-00000000000b")
TRACK_1 = UUID("00000000-0000-4000-8000-000000000001")
TRACK_2 = UUID("00000000-0000-4000-8000-000000000002")


class Clock:
    def __init__(self) -> None:
        self.t = 1_000_000.0

    def __call__(self) -> float:
        return self.t


def report(device=DEV_A, track=TRACK_1, lat=46.9, lng=7.5, **kw) -> PositionReport:
    return PositionReport(device_id=device, track_id=track, lat=lat, lng=lng, machine="Traktor Test", **kw)


def user(*perms: str, email="fahrer@example.invalid") -> CurrentUser:
    return CurrentUser(id="u1", email=email, role="test", permissions=set(perms))


class StoreTest(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = Clock()
        self.s = LivePositions(now=self.clock)

    def test_nur_letzte_position_je_geraet(self) -> None:
        self.s.put(report(lat=46.1), "a@example.invalid")
        self.clock.t += 12
        self.s.put(report(lat=46.2), "a@example.invalid")
        # neue Spur (Fortsetzung) auf demselben Gerät ersetzt ebenfalls
        self.s.put(report(track=TRACK_2, lat=46.3), "a@example.invalid")
        rows = self.s.listing()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["lat"], 46.3)
        self.assertEqual(rows[0]["track_id"], str(TRACK_2))

    def test_zwei_geraete_neueste_zuerst(self) -> None:
        self.s.put(report(device=DEV_A), "a@example.invalid")
        self.clock.t += 5
        self.s.put(report(device=DEV_B, track=TRACK_2), "b@example.invalid")
        self.assertEqual([r["device_id"] for r in self.s.listing()], [str(DEV_B), str(DEV_A)])

    def test_alter_nach_serveruhr_und_verfall(self) -> None:
        # Gerät meldet eine 3 s alte Position; die Gerätezeit selbst spielt keine Rolle
        self.s.put(report(age_ms=3000), "a@example.invalid")
        self.clock.t += 60
        self.assertEqual(self.s.listing()[0]["age_s"], 63.0)
        self.clock.t += EXPIRE_S - 63 + 1
        self.assertEqual(self.s.listing(), [])
        self.assertEqual(len(self.s), 0)  # gelöscht, nicht nur ausgeblendet

    def test_zu_alte_meldung_abgelehnt(self) -> None:
        self.assertFalse(self.s.put(report(age_ms=5 * 60_000), "a@example.invalid"))
        self.assertEqual(self.s.listing(), [])

    def test_stopp_loescht_nur_eigenes(self) -> None:
        self.s.put(report(), "a@example.invalid")
        self.assertFalse(self.s.drop(DEV_A, "andere@example.invalid"))
        self.assertEqual(len(self.s), 1)
        self.assertTrue(self.s.drop(DEV_A, "a@example.invalid"))
        self.assertEqual(self.s.listing(), [])

    def test_fahrer_aus_angabe_sonst_konto(self) -> None:
        self.s.put(report(operator="Fahrer Test"), "a@example.invalid")
        self.s.put(report(device=DEV_B), "b@example.invalid")
        ops = {r["device_id"]: r["operator"] for r in self.s.listing()}
        self.assertEqual(ops[str(DEV_A)], "Fahrer Test")
        self.assertEqual(ops[str(DEV_B)], "b@example.invalid")

    def test_obergrenze(self) -> None:
        for i in range(lp.MAX_ENTRIES):
            self.s.put(report(device=UUID(int=i + 1)), "a@example.invalid")
        with self.assertRaises(HTTPException) as e:
            self.s.put(report(device=UUID(int=10_000)), "a@example.invalid")
        self.assertEqual(e.exception.status_code, 429)
        # ein bekanntes Gerät darf weiter melden
        self.assertTrue(self.s.put(report(device=UUID(int=1)), "a@example.invalid"))

    def test_ungueltige_koordinaten(self) -> None:
        with self.assertRaises(ValueError):
            report(lat=91)
        with self.assertRaises(ValueError):
            report(lng=-181)


class EndpointTest(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = Clock()
        self.old = lp.store
        lp.store = LivePositions(now=self.clock)

    def tearDown(self) -> None:
        lp.store = self.old

    def run_(self, coro):
        return asyncio.run(coro)

    def test_melden_braucht_schreibrecht(self) -> None:
        with self.assertRaises(HTTPException) as e:
            self.run_(lp.report_position(report(), user("betrieb:tracking:read")))
        self.assertEqual(e.exception.status_code, 403)
        self.assertEqual(len(lp.store), 0)
        self.run_(lp.report_position(report(), user("betrieb:tracking:write")))
        self.assertEqual(len(lp.store), 1)

    def test_abrufen_braucht_leserecht(self) -> None:
        self.run_(lp.report_position(report(), user("betrieb:tracking:write")))
        with self.assertRaises(HTTPException) as e:
            self.run_(lp.list_positions(user("betrieb:history:read")))
        self.assertEqual(e.exception.status_code, 403)
        out = self.run_(lp.list_positions(user("betrieb:tracking:read")))
        self.assertEqual(len(out["positions"]), 1)
        self.assertEqual(out["expire_s"], EXPIRE_S)

    def test_stopp_loescht(self) -> None:
        w = user("betrieb:tracking:write", "betrieb:tracking:read")
        self.run_(lp.report_position(report(), w))
        self.run_(lp.stop_sharing(DEV_A, w))
        self.assertEqual(self.run_(lp.list_positions(w))["positions"], [])

    def test_stopp_braucht_schreibrecht(self) -> None:
        self.run_(lp.report_position(report(), user("betrieb:tracking:write")))
        with self.assertRaises(HTTPException):
            self.run_(lp.stop_sharing(DEV_A, user("betrieb:tracking:read")))
        self.assertEqual(len(lp.store), 1)


if __name__ == "__main__":
    unittest.main()
