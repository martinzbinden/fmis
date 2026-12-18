"""Zurücknehmen bei fehlendem Recht, Ende zu Ende gegen die laufende Testinstanz (nie gegen Prod): HTTP im Container.

    docker exec -e FMIS_TEST_API=http://127.0.0.1:8000 fmis-test-backend-1 \
        python -m unittest core.backend.fmis_core.test_sync_revert_db

Der Push-Handler (sync_push.py) setzt bei fehlendem Recht `revert`, damit das Gerät die Eingabe zurücknimmt
(core/frontend/src/outbox.ts, revertRejected). Bis 18.12.2026 kannte das Antwortmodell der Module das Feld nicht
und liess es weg: abgelehnte Zeilen blieben für immer im Postausgang. Deshalb hier über HTTP geprüft, je Modul,
und nicht nur am Rückgabewert von push_rows.

Schreibt nichts in die Daten: Alle Zeilen werden abgelehnt. Legt eine Rolle ohne Rechte und ein Konto dazu an und
räumt beides wieder weg. Das Gegenstück für freigegebene Geräte (dort nie `revert`) steht in
test_device_sessions_db.py.
"""

import os
import unittest
import uuid

from .test_device_sessions_db import API, call


def query(text: str, args: tuple = ()) -> list[tuple]:
    import psycopg

    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        cur = conn.execute(text, args)
        return cur.fetchall() if cur.description else []


@unittest.skipUnless(API, "FMIS_TEST_API nicht gesetzt")
class RevertReachesDevice(unittest.TestCase):
    def setUp(self) -> None:
        from .auth import _issue_session_jwt

        self.role_id, self.user_id = str(uuid.uuid4()), str(uuid.uuid4())
        query("insert into public.roles (id, name, permissions) values (%s, %s, '{}')", (self.role_id, f"test-revert-{self.role_id[:8]}"))
        query(
            "insert into public.users (id, email, role_id, status) values (%s, %s, %s, 'active')",
            (self.user_id, f"revert-{self.user_id[:8]}@fmis-test.invalid", self.role_id),
        )
        self.token = _issue_session_jwt(self.user_id)

    def tearDown(self) -> None:
        query("delete from public.users where id = %s", (self.user_id,))
        query("delete from public.roles where id = %s", (self.role_id,))

    def test_every_module_tells_the_device_to_revert(self) -> None:
        modules = [m[0] for m in query("select key from public.modules where enabled order by key")]
        self.assertTrue(modules)
        for key in modules:
            with self.subTest(module=key):
                history = {"id": str(uuid.uuid4()), "table_name": "nirgends", "row_id": str(uuid.uuid4()), "updated_at": "2026-12-01T00:00:00Z"}
                status, body, _ = call("POST", f"/{key}/sync/push", {"tables": {"data_history": [history]}}, self.token)
                self.assertEqual(status, 200, body)
                self.assertEqual(body["accepted"], {})
                self.assertEqual(
                    body["rejected"],
                    [{"table": "data_history", "id": history["id"], "reason": "forbidden", "detail": "Keine Schreibrechte in diesem Modul", "current": None, "revert": True}],
                )

    def test_new_row_is_dropped_and_changed_row_gets_server_state(self) -> None:
        found = query("select id::text, updated_at from dairy_schafe.animals order by id limit 1")
        if not found:
            self.skipTest("keine Testdaten in dairy_schafe.animals")
        known, stamp = found[0]
        new = str(uuid.uuid4())
        rows = [{"id": new, "updated_at": "2099-01-01T00:00:00Z"}, {"id": known, "updated_at": "2099-01-01T00:00:00Z"}]
        history = {"id": str(uuid.uuid4()), "table_name": "animals", "row_id": known, "updated_at": "2099-01-01T00:00:00Z"}
        status, body, _ = call("POST", "/dairy_schafe/sync/push", {"tables": {"animals": rows, "data_history": [history]}}, self.token)
        self.assertEqual(status, 200, body)
        by_id = {r["id"]: r for r in body["rejected"]}
        self.assertEqual(set(by_id), {new, known, history["id"]})
        for r in by_id.values():
            self.assertEqual((r["reason"], r["revert"]), ("forbidden", True), r)
        # gibt es auf dem Server nicht: Gerät löscht die Zeile
        self.assertIsNone(by_id[new]["current"])
        # gibt es: Gerät überschreibt seine Fassung mit dem Stand des Servers
        self.assertEqual(by_id[known]["current"]["id"], known)
        self.assertEqual(by_id[known]["current"]["updated_at"], stamp.isoformat())
        # und auf dem Server ist nichts geschehen
        self.assertEqual(query("select updated_at from dairy_schafe.animals where id = %s", (known,)), [(stamp,)])
        self.assertEqual(query("select 1 from dairy_schafe.animals where id = %s", (new,)), [])
        self.assertEqual(query("select 1 from dairy_schafe.data_history where id = %s", (history["id"],)), [])


if __name__ == "__main__":
    unittest.main()
