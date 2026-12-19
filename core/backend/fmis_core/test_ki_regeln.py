"""Regeln der KI-Schnittstelle (ki/regeln.py), ohne Datenbank und ohne FastAPI.

    python3 -m unittest core.backend.fmis_core.test_ki_regeln
"""

import datetime as dt
import decimal
import unittest
import uuid

from core.backend.fmis_core.ki import regeln

JETZT = dt.datetime(2026, 12, 19, 12, 0, tzinfo=dt.timezone.utc)
ADMIN = ["core:users:manage", "dairy:animals:read"]


class SchluesselTest(unittest.TestCase):
    def test_neuer_schluessel(self) -> None:
        a, b = regeln.neuer_schluessel(), regeln.neuer_schluessel()
        self.assertTrue(a.startswith("fmis_ki_"))
        self.assertNotEqual(a, b)
        self.assertGreaterEqual(len(a) - len("fmis_ki_"), 43)  # 32 Bytes Zufall
        self.assertEqual(regeln.schluessel_aus_kopf(f"Bearer {a}"), a)

    def test_hash(self) -> None:
        self.assertEqual(len(regeln.schluessel_hash("fmis_ki_x")), 64)
        self.assertNotEqual(regeln.schluessel_hash("fmis_ki_x"), regeln.schluessel_hash("fmis_ki_y"))

    def test_kopf(self) -> None:
        self.assertEqual(regeln.schluessel_aus_kopf("bearer fmis_ki_abc-_1"), "fmis_ki_abc-_1")
        for kopf in (None, "", "Bearer", "Basic fmis_ki_abc", "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x", "fmis_ki_abc",
                     "Bearer fmis_ki_" + "a" * 200, "Bearer fmis_ki_a b", "Bearer fmis_ki_ä"):
            self.assertIsNone(regeln.schluessel_aus_kopf(kopf), kopf)

    def test_laufzeit(self) -> None:
        self.assertEqual(regeln.laufzeit_tage(None), 90)
        self.assertEqual(regeln.laufzeit_tage(365), 365)
        for falsch in (0, -1, 366, True, 1.5, "30"):
            with self.assertRaises(ValueError):
                regeln.laufzeit_tage(falsch)  # type: ignore[arg-type]

    def test_gilt(self) -> None:
        morgen = JETZT + dt.timedelta(days=1)
        self.assertTrue(regeln.schluessel_gilt(JETZT, morgen, None, "active", ADMIN))
        # widerrufen, abgelaufen (auch genau jetzt), Person gesperrt/wartend, kein Admin mehr, Rolle fehlt
        self.assertFalse(regeln.schluessel_gilt(JETZT, morgen, JETZT, "active", ADMIN))
        self.assertFalse(regeln.schluessel_gilt(JETZT, JETZT, None, "active", ADMIN))
        self.assertFalse(regeln.schluessel_gilt(JETZT, JETZT - dt.timedelta(seconds=1), None, "active", ADMIN))
        self.assertFalse(regeln.schluessel_gilt(JETZT, morgen, None, "disabled", ADMIN))
        self.assertFalse(regeln.schluessel_gilt(JETZT, morgen, None, "pending", ADMIN))
        self.assertFalse(regeln.schluessel_gilt(JETZT, morgen, None, "active", ["dairy:animals:read"]))
        self.assertFalse(regeln.schluessel_gilt(JETZT, morgen, None, "active", None))
        self.assertFalse(regeln.schluessel_gilt(JETZT, None, None, "active", ADMIN))


class NetzTest(unittest.TestCase):
    netze = regeln.netze_lesen(None)

    def test_vorgabe(self) -> None:
        self.assertTrue(regeln.im_netz("192.168.0.5", self.netze))
        self.assertTrue(regeln.im_netz("127.0.0.1", self.netze))
        self.assertTrue(regeln.im_netz("::1", self.netze))
        self.assertTrue(regeln.im_netz("::ffff:192.168.0.7", self.netze))
        for aussen in ("192.168.1.5", "10.0.0.1", "172.18.0.3", "203.0.113.9", "2001:db8::1", "", None, "kaputt"):
            self.assertFalse(regeln.im_netz(aussen, self.netze), aussen)

    def test_lesen(self) -> None:
        self.assertEqual(len(regeln.netze_lesen(" 10.0.0.0/8 , ,fd00::/8")), 2)
        self.assertEqual(regeln.netze_lesen(""), [])
        with self.assertRaises(ValueError):
            regeln.netze_lesen("192.168.0.0/24,heimnetz")

    def test_adresse_vom_proxy(self) -> None:
        # Traefik hängt die echte Gegenstelle rechts an; links kann der Aufrufer erfinden, was er will
        self.assertEqual(regeln.client_adresse("172.18.0.2", "192.168.0.5", True), "192.168.0.5")
        gefaelscht = regeln.client_adresse("172.18.0.2", "192.168.0.5, 203.0.113.9", True)
        self.assertEqual(gefaelscht, "203.0.113.9")
        self.assertFalse(regeln.im_netz(gefaelscht, self.netze))
        self.assertIsNone(regeln.client_adresse("172.18.0.2", "192.168.0.5, kaputt", True))
        self.assertEqual(regeln.client_adresse("172.18.0.2", None, True), "172.18.0.2")

    def test_adresse_ohne_proxy(self) -> None:
        # direkt (z.B. anderer Container): X-Forwarded-For zählt gar nicht
        self.assertEqual(regeln.client_adresse("172.18.0.9", "192.168.0.5", False), "172.18.0.9")
        self.assertFalse(regeln.im_netz(regeln.client_adresse("172.18.0.9", "192.168.0.5", False), self.netze))
        self.assertIsNone(regeln.client_adresse("", None, False))

    def test_hosts(self) -> None:
        self.assertEqual(regeln.hosts_lesen("https://fmis.example.test", None), ["fmis.example.test"])
        self.assertEqual(
            regeln.hosts_lesen("https://fmis.example.test/", "alt.example.test, fmis.example.test"),
            ["fmis.example.test", "alt.example.test"],
        )


class BremseTest(unittest.TestCase):
    def test_sechzig_je_minute(self) -> None:
        uhr = [1000.0]
        b = regeln.Ratenbremse(60, uhr=lambda: uhr[0])
        self.assertTrue(all(b.erlauben("a") for _ in range(60)))
        self.assertFalse(b.erlauben("a"))
        self.assertTrue(b.erlauben("b"))  # je Schlüssel
        uhr[0] += 59.9
        self.assertFalse(b.erlauben("a"))
        uhr[0] += 0.2
        self.assertTrue(b.erlauben("a"))


class LimitTest(unittest.TestCase):
    def test_klemmen(self) -> None:
        self.assertEqual(regeln.limit_klemmen(None), 200)
        self.assertEqual(regeln.limit_klemmen(0), 1)
        self.assertEqual(regeln.limit_klemmen(5000), 2000)
        self.assertEqual(regeln.limit_klemmen("50"), 50)
        self.assertEqual(regeln.limit_klemmen("viel"), 200)
        self.assertEqual(regeln.limit_klemmen(True), 200)

    def test_abschneiden_nach_zeilen(self) -> None:
        b = regeln.Begrenzer(3)
        genommen = [b.nehmen([i]) for i in range(5)]
        self.assertEqual(genommen[:4], [True, True, True, False])
        self.assertEqual(b.zeilen, [[0], [1], [2]])
        self.assertTrue(b.abgeschnitten)

    def test_genau_am_limit_nicht_abgeschnitten(self) -> None:
        b = regeln.Begrenzer(3)
        for i in range(3):
            b.nehmen([i])
        self.assertFalse(b.abgeschnitten)

    def test_abschneiden_nach_groesse(self) -> None:
        b = regeln.Begrenzer(1000, max_zeichen=100)
        while b.nehmen(["x" * 30]):
            pass
        self.assertTrue(b.abgeschnitten)
        self.assertLessEqual(b.zeichen, 100)
        self.assertGreaterEqual(len(b.zeilen), 1)

    def test_erste_zeile_auch_wenn_gross(self) -> None:
        b = regeln.Begrenzer(10, max_zeichen=10)
        self.assertTrue(b.nehmen(["x" * 50]))
        self.assertFalse(b.nehmen(["y"]))

    def test_json_werte(self) -> None:
        u = uuid.uuid4()
        werte = [regeln.json_wert(v) for v in (decimal.Decimal("1.50"), dt.date(2026, 1, 2), u, b"ab", float("nan"), "x" * 5000, {"a": [dt.date(2026, 1, 1)]})]
        self.assertEqual(werte[:5], ["1.50", "2026-01-02", str(u), "base64:YWI=", "nan"])
        self.assertEqual(len(werte[5]), regeln.MAX_ZELLE_ZEICHEN)
        self.assertEqual(werte[6], {"a": ["2026-01-01"]})

    def test_kuerzen(self) -> None:
        self.assertEqual(regeln.kuerzen("abc", 5), "abc")
        self.assertEqual(regeln.kuerzen("abcdef", 4), "abc…")
        self.assertIsNone(regeln.kuerzen(None, 3))


class RollenPasswortTest(unittest.TestCase):
    def test_abgeleitet(self) -> None:
        a = regeln.rollen_passwort("geheim-1")
        self.assertEqual(a, regeln.rollen_passwort("geheim-1"))  # alle Prozesse gleich
        self.assertNotEqual(a, regeln.rollen_passwort("geheim-2"))
        self.assertNotIn("geheim", a)
        self.assertEqual(len(a), 64)


if __name__ == "__main__":
    unittest.main()
