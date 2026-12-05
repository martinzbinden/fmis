"""Claims des fmis-Tokens: exp, renew_at (session_claims.py, von auth.py benutzt)."""

import unittest
from datetime import datetime, timezone

import jwt

from core.backend.fmis_core.session_claims import session_claims

DAY = 86400
SECRET = "test-secret-mindestens-32-bytes-lang"


def _decode(claims: dict) -> dict:
    token = jwt.encode(claims, SECRET, algorithm="HS256")
    return jwt.decode(token, SECRET, algorithms=["HS256"])


class SessionClaimsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.now = datetime.now(timezone.utc)
        self.ts = int(self.now.timestamp())

    def test_exp_and_renew_at(self) -> None:
        data = _decode(session_claims("u1", self.now, 420, 365))
        self.assertEqual(data["sub"], "u1")
        self.assertAlmostEqual(data["exp"], self.ts + 420 * DAY, delta=2)
        self.assertAlmostEqual(data["renew_at"], self.ts + 365 * DAY, delta=2)
        self.assertIsInstance(data["renew_at"], int)
        self.assertNotIn("sso_at", data)
        self.assertNotIn("iat", data)

    def test_renew_at_never_after_exp(self) -> None:
        data = _decode(session_claims("u1", self.now, 30, 365))
        self.assertLessEqual(data["renew_at"], data["exp"])
        self.assertAlmostEqual(data["renew_at"], self.ts + 30 * DAY, delta=2)

    def test_sso_at(self) -> None:
        data = _decode(session_claims("u1", self.now, 420, 365, sso=True))
        self.assertAlmostEqual(data["sso_at"], self.ts, delta=2)


if __name__ == "__main__":
    unittest.main()


class PortalFreshTest(unittest.TestCase):
    """Frist der Portal-Prüfung für die Verwaltung (session_claims.portal_fresh)."""

    NOW = 1_800_000_000.0

    def test_ohne_portal_oder_frist_immer_frisch(self) -> None:
        from core.backend.fmis_core.session_claims import portal_fresh

        self.assertTrue(portal_fresh(None, self.NOW, False, 24))
        self.assertTrue(portal_fresh(None, self.NOW, True, 0))
        self.assertTrue(portal_fresh(self.NOW - 999 * 3600, self.NOW, True, 0))

    def test_innerhalb_und_nach_der_frist(self) -> None:
        from core.backend.fmis_core.session_claims import portal_fresh

        self.assertTrue(portal_fresh(self.NOW, self.NOW, True, 24))
        self.assertTrue(portal_fresh(self.NOW - 24 * 3600, self.NOW, True, 24))
        self.assertFalse(portal_fresh(self.NOW - 24 * 3600 - 1, self.NOW, True, 24))

    def test_token_ohne_portal_pruefung_ist_mit_portal_nicht_frisch(self) -> None:
        from core.backend.fmis_core.session_claims import portal_fresh

        for wert in (None, "", "abc", [], {}):
            self.assertFalse(portal_fresh(wert, self.NOW, True, 24), wert)

    def test_zukunft_zaehlt_nicht(self) -> None:
        from core.backend.fmis_core.session_claims import portal_fresh

        self.assertFalse(portal_fresh(self.NOW + 60, self.NOW, True, 24))
