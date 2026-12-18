"""Gerätefreigabe Ende zu Ende gegen die laufende Testinstanz (nie gegen Prod): HTTP im Container, echtes Postgres.

    docker exec -e FMIS_TEST_API=http://127.0.0.1:8000 fmis-test-backend-1 \
        python -m unittest core.backend.fmis_core.test_device_sessions_db

Braucht TEST_LOGIN_PASSWORD (nur in der Testinstanz gesetzt). Räumt die angelegten Freigaben wieder weg.
"""

import json
import os
import unittest
import urllib.error
import urllib.request
import uuid

API = os.environ.get("FMIS_TEST_API")


def call(method: str, path: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict, dict]:
    req = urllib.request.Request(f"{API}{path}", method=method, data=None if body is None else json.dumps(body).encode())
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read() or b"{}"), {k.lower(): v for k, v in r.headers.items()}
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}"), {k.lower(): v for k, v in e.headers.items()}


def sql(query: str, args: tuple = ()) -> None:
    import psycopg

    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute(query, args)


@unittest.skipUnless(API, "FMIS_TEST_API nicht gesetzt")
class DeviceSessions(unittest.TestCase):
    def setUp(self) -> None:
        status, body, _ = call("POST", "/auth/password-login", {"password": os.environ["TEST_LOGIN_PASSWORD"]})
        self.assertEqual(status, 200)
        self.person = body["access_token"]
        self.device_id = str(uuid.uuid4())

    def tearDown(self) -> None:
        sql("delete from public.device_sessions where device_id = %s", (self.device_id,))

    def _start(self) -> dict:
        status, body, _ = call("POST", "/auth/device/start", {"device_id": self.device_id, "device_name": "  Test\nTablet ", "pending_rows": 2})
        self.assertEqual(status, 200, body)
        return body

    def _poll(self, s: dict) -> dict:
        return call("POST", "/auth/device/poll", {"id": s["id"], "secret": s["secret"]})[1]

    def _release(self, **options: object) -> tuple[str, dict]:
        s = self._start()
        status, body, _ = call("POST", "/auth/device/approve", {"code": s["code"], **options}, self.person)
        self.assertEqual(status, 200, body)
        got = self._poll(s)
        self.assertEqual(got["status"], "approved")
        return got["access_token"], s

    def test_flow_and_limits(self) -> None:
        s = self._start()
        self.assertEqual(self._poll(s)["status"], "pending")
        # Code allein holt kein Token, ohne Anmeldung keine Freigabe
        self.assertEqual(call("POST", "/auth/device/poll", {"id": s["id"], "secret": s["code"]})[1]["status"], "expired")
        self.assertIn(call("POST", "/auth/device/approve", {"code": s["code"]})[0], (401, 403))
        status, info, _ = call("POST", "/auth/device/lookup", {"code": s["code"].lower()}, self.person)
        self.assertEqual((status, info["device_name"], info["pending_rows"], info["known_since"]), (200, "Test Tablet", 2, None))
        self.assertEqual(call("POST", "/auth/device/approve", {"code": s["code"]}, self.person)[0], 200)
        # nur einmal
        self.assertEqual(call("POST", "/auth/device/approve", {"code": s["code"]}, self.person)[0], 404)
        token = self._poll(s)["access_token"]

        me = call("GET", "/auth/me", token=token)[1]
        self.assertEqual(me["device"]["name"], "Test Tablet")
        self.assertIn("dairy_schafe:milk:write", me["permissions"])
        self.assertFalse({p for p in me["permissions"] if p.startswith("core:") and p != "core:korrektur:write"})
        # Verwaltung, Persönliches und weitere Freigaben sind zu
        for method, path, body in (
            ("GET", "/admin/users", None), ("GET", "/admin/mail", None), ("GET", "/admin/release", None),
            ("POST", "/auth/device/lookup", {"code": s["code"]}), ("POST", "/auth/device/approve", {"code": s["code"]}),
            ("GET", "/auth/devices", None), ("POST", f"/auth/devices/{s['id']}/end", None),
            ("POST", "/core/my-links", {"title": "x", "url": "https://example.org"}),
            ("POST", "/betrieb/duty/feed-token", {}), ("GET", "/betrieb/duty/feed-tokens", None), ("GET", "/betrieb/shop/settings", None),
            ("POST", "/wiesenjournal/parcels/import-from-fields?year=2026", {}), ("POST", "/wiesenjournal/fertilization/recompute-shares?year=2026", {}),
            ("POST", "/tiere/reader/database", {}), ("POST", "/betrieb/duty/school-sync", {}), ("POST", "/bau/sync/overlays", {}),
            ("POST", "/tiere/documents?filename=x.pdf&title=x", {}), ("DELETE", f"/tiere/documents/{uuid.uuid4()}", None),
        ):
            self.assertEqual(call(method, path, body, token)[0], 403, path)
        self.assertEqual(call("POST", "/dairy_schafe/sync/push?atomic=1", {"tables": {}}, token)[0], 403)
        self.assertEqual(call("POST", "/dairy_schafe/sync/push", {"tables": {}}, token)[0], 200)

    def test_extend_is_readonly_and_keeps_push_whole(self) -> None:
        token, _ = self._release()
        status, state, _ = call("POST", "/auth/device/extend", {}, token)
        self.assertEqual((status, state["readonly"]), (200, True))
        status, _, headers = call("POST", "/dairy_schafe/sync/push", {"tables": {}}, token)
        self.assertEqual((status, headers.get("x-fmis-device")), (423, "readonly"))
        self.assertEqual(call("GET", "/dairy_schafe/sync/pull", token=token)[0], 200)
        # Bedienung hebt «nur lesen» nicht auf
        self.assertTrue(call("POST", "/auth/device/touch", {}, token)[1]["readonly"])
        self.assertTrue(all(p.endswith(":read") for p in call("GET", "/auth/me", token=token)[1]["permissions"]))

    def test_everyday_level(self) -> None:
        token, _ = self._release(level="alltag", idle_hours=1)
        me = call("GET", "/auth/me", token=token)[1]
        self.assertIn("dairy_schafe:milk:write", me["permissions"])
        self.assertNotIn("livestock:expenses:write", me["permissions"])
        self.assertNotIn("fields:dz:read", me["permissions"])
        # Eingabe ohne Recht (z.B. von der vorherigen Person): abgelehnt, aber das Gerät soll sie behalten
        row = {"id": str(uuid.uuid4()), "updated_at": "2026-12-01T00:00:00Z"}
        history = {"id": str(uuid.uuid4()), "table_name": "expenses", "row_id": row["id"], "updated_at": "2026-12-01T00:00:00Z"}
        status, body, _ = call("POST", "/livestock/sync/push", {"tables": {"expenses": [row], "data_history": [history]}}, token)
        self.assertEqual((status, len(body["rejected"])), (200, 2), body)
        for r in body["rejected"]:
            self.assertEqual(r["reason"], "forbidden")
            # nie ein Auftrag zum Verwerfen, auch kein Stand des Servers zum Überschreiben
            # (test_sync_revert_db.py: dieselbe Ablehnung an ein persönliches Gerät trägt revert true)
            self.assertIs(r["revert"], False)
            self.assertIsNone(r["current"])

    def test_end_from_afar_and_expiry(self) -> None:
        token, s = self._release()
        self.assertIn(s["id"], [d["id"] for d in call("GET", "/auth/devices", token=self.person)[1]])
        self.assertEqual(call("POST", f"/auth/devices/{s['id']}/end", {}, self.person)[0], 200)
        status, _, headers = call("GET", "/auth/me", token=token)
        self.assertEqual((status, headers.get("x-fmis-device")), (401, "ended"))

        token, s = self._release()
        sql("update public.device_sessions set active_until = now() - interval '1 second' where id = %s", (s["id"],))
        for path in ("/auth/device/touch", "/auth/device/extend"):
            self.assertEqual(call("POST", path, {}, token)[0], 401, path)

    def test_new_release_replaces_old(self) -> None:
        old, _ = self._release()
        new, s = self._release()
        self.assertEqual([d["id"] for d in call("GET", "/auth/devices", token=self.person)[1] if d["device_name"] == "Test Tablet"], [s["id"]])
        self.assertEqual(call("GET", "/auth/me", token=new)[0], 200)
        self.assertEqual(call("POST", "/auth/device/touch", {}, old)[0], 409)
        sql("update public.device_sessions set ended_at = now() where device_id = %s and id <> %s", (self.device_id, s["id"]))
        self.assertEqual(call("GET", "/auth/me", token=old)[0], 401)

    def test_expired_code(self) -> None:
        s = self._start()
        sql("update public.device_sessions set code_expires_at = now() - interval '1 second' where id = %s", (s["id"],))
        self.assertEqual(call("POST", "/auth/device/approve", {"code": s["code"]}, self.person)[0], 404)
        self.assertEqual(self._poll(s)["status"], "expired")


if __name__ == "__main__":
    unittest.main()
