"""Sperrliste der KI-Schnittstelle (ki/regeln.py) gegen das Schema aus den Migrationen, ohne Datenbank.

    python3 -m unittest core.backend.fmis_core.test_ki_sperrliste

Bricht, wenn eine Spalte, die nach Geheimnis klingt (token, secret, passwort, hash, key, credential, p256dh, auth,
endpoint, session …), in einer Tabelle steht, die fmis_ki lesen darf, und nicht ausdrücklich als harmlos eingetragen
ist. Dann entweder die Tabelle in regeln.SPERRLISTE aufnehmen oder die Spalte in HARMLOS(_SPALTEN) begründen.
Das Schema liest derselbe Parser wie test_anonym_regeln (alle Migrationen in der Reihenfolge von db.run_migrations).
"""

import unittest

from core.backend.fmis_core.ki import regeln
from core.backend.fmis_core.test_anonym_regeln import regeln_laden, schema_aus_migrationen


class SperrlisteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.schema = schema_aus_migrationen()

    def test_keine_verdaechtigen_spalten_lesbar(self) -> None:
        self.assertEqual(regeln.verdaechtige_spalten(self.schema), [], "Geheimnis-Spalte für fmis_ki lesbar (ki/regeln.py)")

    def test_sperrliste_gibt_es(self) -> None:
        self.assertEqual(sorted(set(regeln.SPERRLISTE) - set(self.schema)), [], "Sperrliste nennt Tabellen, die es nicht gibt")

    def test_harmlos_gibt_es(self) -> None:
        alle = {f"{t}.{sp}" for t, spalten in self.schema.items() for sp in spalten}
        namen = {sp for spalten in self.schema.values() for sp in spalten}
        self.assertEqual(sorted(set(regeln.HARMLOS) - alle), [])
        self.assertEqual(sorted(set(regeln.HARMLOS_SPALTEN) - namen), [])

    def test_zugaenge_der_anonymisierung_gesperrt(self) -> None:
        # Was die Anonymisierung als Zugang ganz leert, gehört (fast) alles auch hier gesperrt
        anonym = regeln_laden()
        zugaenge = {"public.login_tokens", "public.device_sessions", "public.mail_link", "public.api_tokens",
                    "betrieb.duty_feed_tokens", "betrieb.shop_link"}
        for t in zugaenge:
            self.assertTrue(anonym[t].get("leeren"), t)
            self.assertIn(t, regeln.SPERRLISTE)

    def test_erkennt_neue_geheimnisse(self) -> None:
        probe = {
            "betrieb.wetter_link": ["id", "api_key", "url"],
            "public.push_abos": ["id", "endpoint", "p256dh", "auth"],
            "tiere.lesegeraet_zugang": ["id", "passwort", "benutzer"],
            "fields.x": ["id", "client_secret", "refresh_token", "pin_hash"],
            "public.login_tokens": ["token_hash"],  # gesperrt: zählt nicht
        }
        self.assertEqual(
            regeln.verdaechtige_spalten(probe),
            ["betrieb.wetter_link.api_key", "fields.x.client_secret", "fields.x.refresh_token", "fields.x.pin_hash",
             "public.push_abos.endpoint", "public.push_abos.p256dh", "public.push_abos.auth",
             "tiere.lesegeraet_zugang.passwort", "tiere.lesegeraet_zugang.benutzer"],
        )


if __name__ == "__main__":
    unittest.main()
