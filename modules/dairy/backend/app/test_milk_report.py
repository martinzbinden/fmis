"""Milchmeldung ohne Anmeldung: Prüfung, Token, Drosselung. Ohne Datenbank:
python -m unittest modules.dairy.backend.app.test_milk_report
"""

import unittest
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from modules.dairy.backend.app.milk_report import NOTES_MAX, ReportError, Throttle, parse_report, report_id, token_ok

# 23:30 UTC am 9. ist in Zürich schon der 10.
NOW = datetime(2026, 6, 9, 23, 30, tzinfo=timezone.utc)


def milked(**extra):
    return {"kind": "gemolken", "date": "2026-06-10", "total_kg": 100, "tank_kg": 95.5, "name": "Test Eins", **extra}


def withdrawal(**extra):
    return {"kind": "bezug", "date": "2026-06-10", "withdrawn_kg": 5, "purpose": "haushalt", "name": "Test Eins", **extra}


class ParseTest(unittest.TestCase):
    def bad(self, raw):
        with self.assertRaises(ReportError, msg=repr(raw)):
            parse_report(raw, NOW)

    def test_gemolken(self):
        row = parse_report(milked(total_kg="100,5", notes=" a\r\nb\x00\x07 "), NOW)
        self.assertEqual((row["total_kg"], row["tank_kg"]), (Decimal("100.50"), Decimal("95.50")))
        self.assertEqual(row["occurred_at"], NOW)
        self.assertEqual(row["notes"], "a\nb")
        self.assertIsNone(row["withdrawn_kg"])

    def test_mengen(self):
        for v in (0, -1, 3000.01, None, "", "abc", True, float("nan"), float("inf"), "1e999999", [], 0.001):
            self.bad(milked(total_kg=v))
        self.bad(milked(tank_kg=100.01))
        self.bad(milked(tank_kg=-0.1))
        self.assertEqual(parse_report(milked(total_kg=3000, tank_kg=0), NOW)["tank_kg"], 0)

    def test_bezug(self):
        self.assertEqual(parse_report(withdrawal(withdrawn_kg=10), NOW)["withdrawn_kg"], 10)
        for extra in ({"withdrawn_kg": 10.01}, {"withdrawn_kg": 0}, {"purpose": None}, {"purpose": "anderes"}, {"purpose": ["haushalt"]}):
            self.bad(withdrawal(**extra))

    def test_fremde_felder_zaehlen_nicht(self):
        row = parse_report(withdrawal(total_kg=9, source="app", reporter_email="x@example.com", delivered_kg=5), NOW)
        self.assertIsNone(row["total_kg"])
        self.assertFalse({"source", "reporter_email", "delivered_kg"} & set(row))

    def test_leerung_nur_mit_anmeldung(self):
        self.bad(milked(kind="leerung"))
        self.bad(milked(kind=None))
        self.bad([])
        self.bad(None)

    def test_datum_nach_ortszeit(self):
        self.assertEqual(parse_report(milked(date="2026-06-08"), NOW)["event_date"], date(2026, 6, 8))
        for d in ("2026-06-07", "2026-06-11", "", None, 5):
            self.bad(milked(date=d))

    def test_nachgemeldet_zaehlt_mittags(self):
        at = parse_report(milked(date="2026-06-09"), NOW)["occurred_at"]
        self.assertEqual(at.astimezone(timezone.utc), datetime(2026, 6, 9, 10, 0, tzinfo=timezone.utc))

    def test_name(self):
        self.assertEqual(parse_report(milked(name="  Test\n\u202e Eins\x00 "), NOW)["reporter_name"], "Test Eins")
        for n in (None, "", " ", "A", "x" * 61, 5):
            self.bad(milked(name=n))

    def test_notiz(self):
        self.assertIsNone(parse_report(milked(notes="  \n "), NOW)["notes"])
        self.assertEqual(len(parse_report(milked(notes="x" * NOTES_MAX), NOW)["notes"]), 500)
        self.bad(milked(notes="x" * 501))
        self.bad(milked(notes={"a": 1}))

    def test_kennung(self):
        i = "11111111-2222-4333-8444-555555555555"
        self.assertEqual(report_id({"id": i}), uuid.UUID(i))
        for raw in ({}, {"id": 5}, {"id": "x"}, {"id": None}):
            self.assertIsInstance(report_id(raw), uuid.UUID)


class TokenTest(unittest.TestCase):
    def test_token(self):
        self.assertTrue(token_ok(True, "abc", "abc"))
        for enabled, stored, given in ((False, "abc", "abc"), (None, "abc", "abc"), (True, None, ""), (True, "", ""), (True, "abc", "abd"), (True, "abc", "äbc"), (True, "abc", "\ud800")):
            self.assertFalse(token_ok(enabled, stored, given))


class ThrottleTest(unittest.TestCase):
    def test_fenster(self):
        t = [0.0]
        th = Throttle(2, 60, lambda: t[0])
        th.hit("a")
        self.assertFalse(th.full("a"))
        t[0] = 30
        th.hit("a")
        self.assertTrue(th.full("a"))
        self.assertFalse(th.full("b"))
        t[0] = 60
        self.assertFalse(th.full("a"))

    def test_waechst_nicht_unbegrenzt(self):
        th = Throttle(2, 60, lambda: 0.0)
        th.MAX_KEYS = 10
        for i in range(50):
            th.hit(str(i))
        self.assertLessEqual(len(th._hits), 10)


if __name__ == "__main__":
    unittest.main()
