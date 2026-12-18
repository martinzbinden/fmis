"""Sync-Push gegen echtes Postgres: nicht mitgeschickte Spalten bleiben stehen.

Läuft nur mit FMIS_TEST_DSN (z. B. in der lokalen Testinstanz:
`docker exec -e FMIS_TEST_DSN="$DATABASE_URL" fmis-test-backend-1 python -m unittest core.backend.fmis_core.test_sync_push_db`).
Legt ein eigenes Schema an und räumt es wieder ab.
"""

import asyncio
import os
import unittest
import uuid

DSN = os.environ.get("FMIS_TEST_DSN")
SCHEMA = "sync_push_test"
COLS = ["id", "sex", "color", "tail_length_cm", "updated_at"]


@unittest.skipUnless(DSN, "FMIS_TEST_DSN nicht gesetzt")
class PushKeepsMissingColumnsTest(unittest.TestCase):
    def test_push(self) -> None:
        asyncio.run(self._run())

    async def _run(self) -> None:
        from psycopg_pool import AsyncConnectionPool

        from core.backend.fmis_core.auth import CurrentUser
        from core.backend.fmis_core.sync_push import PushResponse, push_rows

        user = CurrentUser(id="u1", email="test@example.org", role="admin", permissions={"test:write"})
        pool = AsyncConnectionPool(DSN, kwargs={"options": f"-c search_path={SCHEMA}"}, open=False)
        await pool.open()
        try:
            async with pool.connection() as conn:
                await conn.execute(f"drop schema if exists {SCHEMA} cascade")
                await conn.execute(f"create schema {SCHEMA}")
                await conn.execute(
                    "create table offspring (id uuid primary key, sex text, color text, tail_length_cm numeric(4,1), updated_at timestamptz)"
                )
                await conn.commit()

            rid = str(uuid.uuid4())

            async def push(row: dict) -> dict:
                return await push_rows(pool, {"offspring": [row]}, user, {"offspring": COLS}, {"offspring": "test"})

            async def stored() -> tuple:
                async with pool.connection() as conn:
                    cur = await conn.execute("select sex, color, tail_length_cm::float from offspring where id = %s", (rid,))
                    return await cur.fetchone()

            # neues Gerät legt die Zeile mit allen Spalten an
            r = await push({"id": rid, "sex": "w", "color": "schwarz", "tail_length_cm": 22.5, "updated_at": "2026-12-09T10:00:00Z"})
            self.assertEqual(r["rejected"], [])
            self.assertEqual(await stored(), ("w", "schwarz", 22.5))

            # altes Gerät ändert das Geschlecht und kennt color/tail_length_cm nicht: beide bleiben
            await push({"id": rid, "sex": "m", "updated_at": "2026-12-09T11:00:00Z"})
            self.assertEqual(await stored(), ("m", "schwarz", 22.5))

            # neues Gerät leert die Schwanzlänge bewusst (Schlüssel mit null): wird geleert
            await push({"id": rid, "sex": "m", "color": "schwarz", "tail_length_cm": None, "updated_at": "2026-12-09T12:00:00Z"})
            self.assertEqual(await stored(), ("m", "schwarz", None))

            # älterer Stand überschreibt nie
            await push({"id": rid, "sex": "w", "color": "weiss", "tail_length_cm": 30, "updated_at": "2026-12-09T09:00:00Z"})
            self.assertEqual(await stored(), ("m", "schwarz", None))

            # altes Gerät legt eine neue Zeile an: fehlende Spalten sind leer wie bisher
            rid2 = str(uuid.uuid4())
            await push_rows(pool, {"offspring": [{"id": rid2, "sex": "w", "updated_at": "2026-12-09T10:00:00Z"}]}, user, {"offspring": COLS}, {"offspring": "test"})
            async with pool.connection() as conn:
                cur = await conn.execute("select sex, color, tail_length_cm from offspring where id = %s", (rid2,))
                self.assertEqual(await cur.fetchone(), ("w", None, None))

            # fehlendes Recht: persönliches Gerät nimmt die Eingabe zurück, ein freigegebenes behält sie samt Verlauf
            for device in (None, object()):
                weak = CurrentUser(id="u2", email="b@example.org", role=None, permissions={"other:write"}, device=device)
                tables = {"offspring": [{"id": rid, "sex": "w", "updated_at": "2026-12-10T10:00:00Z"}],
                          "data_history": [{"id": str(uuid.uuid4()), "table_name": "offspring", "row_id": rid}]}
                areas = {"offspring": "test", "notes": "other", "data_history": "test"}
                r = await push_rows(pool, tables, weak, {"offspring": COLS, "notes": ["id"], "data_history": ["id", "table_name", "row_id"]}, areas)
                self.assertEqual([x["reason"] for x in r["rejected"]], ["forbidden", "forbidden"])
                self.assertEqual([x.get("revert", False) for x in r["rejected"]], [device is None] * 2)
                # das Antwortmodell lässt kein Feld weg (sonst erreicht `revert` das Gerät nicht)
                self.assertEqual(PushResponse(**r).model_dump(exclude_unset=True), r)
            self.assertEqual(await stored(), ("m", "schwarz", None))
        finally:
            async with pool.connection() as conn:
                await conn.execute(f"drop schema if exists {SCHEMA} cascade")
                await conn.commit()
            await pool.close()


if __name__ == "__main__":
    unittest.main()
