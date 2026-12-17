"""Regeln der Gerätefreigabe (device_policy.py).

    python3 -m unittest core.backend.fmis_core.test_device_policy
"""

import unittest
from datetime import datetime, timedelta, timezone

from core.backend.fmis_core.device_policy import (
    CODE_ALPHABET,
    blocks_request,
    device_permissions,
    is_active,
    next_active_until,
    normalize_code,
)

T0 = datetime(2026, 12, 17, 5, 0, tzinfo=timezone.utc)
H = timedelta(hours=1)
OWN = {"dairy:milk:read", "dairy:milk:write", "fields:dz:read", "core:users:manage", "core:modules:manage", "core:import:write", "core:korrektur:write"}
EVERYDAY = {"dairy:milk:read", "dairy:milk:write", "tiere:herden:write"}


class Permissions(unittest.TestCase):
    def test_never_admin_or_import(self) -> None:
        for level in ("alles", "alltag", "lesen", None, "unfug"):
            got = device_permissions(OWN, EVERYDAY, level, False)
            self.assertLessEqual(got, OWN)
            self.assertFalse({p for p in got if p.startswith("core:")} - {"core:korrektur:write"}, level)

    def test_levels(self) -> None:
        self.assertEqual(device_permissions(OWN, EVERYDAY, "alles", False), {"dairy:milk:read", "dairy:milk:write", "fields:dz:read", "core:korrektur:write"})
        # Schnittmenge: nie ein Recht, das die Person selbst nicht hat (tiere:herden:write)
        self.assertEqual(device_permissions(OWN, EVERYDAY, "alltag", False), {"dairy:milk:read", "dairy:milk:write"})
        self.assertEqual(device_permissions(OWN, EVERYDAY, "lesen", False), {"dairy:milk:read", "fields:dz:read"})

    def test_readonly_and_unknown_level_only_read(self) -> None:
        self.assertEqual(device_permissions(OWN, EVERYDAY, "alltag", True), {"dairy:milk:read"})
        self.assertTrue(all(p.endswith(":read") for p in device_permissions(OWN, EVERYDAY, "unfug", False)))


class Limits(unittest.TestCase):
    def test_idle_moves_with_use_up_to_the_working_day(self) -> None:
        self.assertEqual(next_active_until(T0, T0, 6, "alles", False), T0 + 6 * H)
        self.assertEqual(next_active_until(T0 + 5 * H, T0, 6, "alles", False), T0 + 11 * H)
        self.assertEqual(next_active_until(T0 + 13 * H, T0, 6, "alles", False), T0 + 16 * H)

    def test_readonly_up_to_seven_days(self) -> None:
        self.assertEqual(next_active_until(T0 + 15 * H, T0, 6, "alles", True), T0 + 21 * H)
        self.assertEqual(next_active_until(T0 + 166 * H, T0, 6, "alles", True), T0 + 168 * H)

    def test_active(self) -> None:
        until = T0 + 6 * H
        self.assertTrue(is_active(T0 + 5 * H, T0, until, None, "alles", False))
        self.assertFalse(is_active(until, T0, until, None, "alles", False))
        self.assertFalse(is_active(T0 + H, T0, until, T0 + H, "alles", False))
        # abgelöst: noch kurz gültig
        self.assertTrue(is_active(T0 + H, T0, until, T0 + H + timedelta(minutes=2), "alles", False))
        self.assertFalse(is_active(T0, None, None, None, None, False))
        # feste Grenze gilt auch, wenn active_until (falsch) weiter reicht
        self.assertFalse(is_active(T0 + 17 * H, T0, T0 + 100 * H, None, "alles", False))


class Requests(unittest.TestCase):
    def test_readonly_blocks_whole_push(self) -> None:
        self.assertTrue(blocks_request("POST", "/dairy/sync/push", "alles", True))
        self.assertTrue(blocks_request("DELETE", "/tiere/documents/x", "lesen", False))
        self.assertFalse(blocks_request("GET", "/dairy/sync/pull", "alles", True))
        self.assertFalse(blocks_request("POST", "/auth/device/end", "alles", True))
        self.assertFalse(blocks_request("POST", "/wiesenjournal/fertilization/coverage", "lesen", False))
        self.assertTrue(blocks_request("POST", "/wiesenjournal/fertilization/recompute-shares", "lesen", False))
        self.assertFalse(blocks_request("POST", "/dairy/sync/push", "alltag", False))


class Code(unittest.TestCase):
    def test_normalize(self) -> None:
        self.assertEqual(normalize_code(" abcd-2345 "), "ABCD2345")
        for bad in ("", "ABCD234", "ABCD23456", "ABCD234O", "ABCD234%"):
            self.assertEqual(normalize_code(bad), "", bad)
        self.assertFalse(set("01OIL") & set(CODE_ALPHABET))


if __name__ == "__main__":
    unittest.main()
