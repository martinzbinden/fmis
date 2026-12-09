"""Sync-Push: Spalten, die ein Gerät nicht mitschickt, bleiben auf dem Server stehen (sync_push.upsert_sql).

Die Abfragen werden hier nur als Text geprüft. Gegen Postgres läuft `test_sync_push_db.py` (braucht FMIS_TEST_DSN).
"""

import unittest

from core.backend.fmis_core.sync_push import upsert_sql

COLS = ["id", "birth_id", "sex", "birth_weight_kg", "updated_at", "color", "tail_length_cm"]


class UpsertSqlTest(unittest.TestCase):
    def test_all_columns_sent_updates_all(self) -> None:
        sql = upsert_sql("birth_offspring", COLS, set(), COLS)
        self.assertIn('insert into "birth_offspring" ("id", "birth_id", "sex", "birth_weight_kg", "updated_at", "color", "tail_length_cm")', sql)
        for c in COLS[1:]:
            self.assertIn(f'"{c}" = excluded."{c}"', sql)
        self.assertNotIn('"id" = excluded', sql)
        self.assertTrue(sql.endswith('where "birth_offspring".updated_at < excluded.updated_at'))

    def test_missing_columns_are_not_overwritten(self) -> None:
        # älterer App-Stand: kennt color und tail_length_cm nicht
        sent = ["id", "birth_id", "sex", "birth_weight_kg", "updated_at"]
        sql = upsert_sql("birth_offspring", COLS, set(), sent)
        self.assertIn('"sex" = excluded."sex"', sql)
        self.assertNotIn('"color" = excluded', sql)
        self.assertNotIn('"tail_length_cm" = excluded', sql)
        # eingefügt wird weiterhin mit allen Spalten (neue Zeile: fehlende = null)
        self.assertIn('"color", "tail_length_cm") values (', sql)

    def test_null_value_counts_as_sent(self) -> None:
        # «mitgeschickt» heisst: Schlüssel vorhanden, auch mit null (Wert bewusst geleert)
        row = {"id": "x", "updated_at": "2026-12-09T10:00:00Z", "tail_length_cm": None}
        sql = upsert_sql("birth_offspring", COLS, set(), [c for c in COLS if c in row])
        self.assertIn('"tail_length_cm" = excluded."tail_length_cm"', sql)
        self.assertNotIn('"color" = excluded', sql)

    def test_only_id_sent_does_nothing_on_conflict(self) -> None:
        self.assertTrue(upsert_sql("birth_offspring", COLS, set(), ["id"]).endswith("on conflict (id) do nothing"))

    def test_history_is_never_overwritten(self) -> None:
        sql = upsert_sql("data_history", ["id", "table_name", "row_id"], set(), ["id", "table_name", "row_id"])
        self.assertTrue(sql.endswith("on conflict (id) do nothing"))

    def test_geometry_placeholder(self) -> None:
        sql = upsert_sql("fields", ["id", "geom", "updated_at"], {"geom"}, ["id", "geom", "updated_at"])
        self.assertIn("ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326)", sql)
        self.assertIn('"geom" = excluded."geom"', sql)


if __name__ == "__main__":
    unittest.main()
