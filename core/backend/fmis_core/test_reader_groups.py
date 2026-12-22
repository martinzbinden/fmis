"""«Neuste lesen» / «Gruppe lesen» (reader_groups.py), auch gegen das falsche Gerät tools/apr600_fake.py.

Aufruf aus dem Repo: python3 -m unittest core.backend.fmis_core.test_reader_groups (nur Standardbibliothek)."""

import importlib.util
import unittest
from pathlib import Path

from core.backend.fmis_core import reader_groups as rg
from core.backend.fmis_core.agrident import acquire_reader

FAKE = Path(__file__).resolve().parents[3] / "tools" / "apr600_fake.py"


def raw(*numbers: int) -> str:
    """Antwort von XGGROUP mit erfundenen Schafmarken."""
    rows = [f"[{i}|01122026|0800{i:02d}|0|0|FDX|07560000{n:08d}||]" for i, n in enumerate(numbers, 1)]
    return "\r\n".join(["[XGGROUP|1]", *rows])


def group(gid: str, count: int | None) -> dict:
    return {"group_id": gid, "name": None, "count": count}


class PureTest(unittest.TestCase):
    def test_last_filled_skips_empty(self) -> None:
        self.assertEqual(rg.last_filled([group("1", 3), group("2", 5), group("3", 0)])["group_id"], "2")

    def test_last_filled_none(self) -> None:
        self.assertIsNone(rg.last_filled([]))
        self.assertIsNone(rg.last_filled([group("1", 0)]))

    def test_unique_tags_keeps_device_order(self) -> None:
        self.assertEqual(rg.unique_tags(raw(99990002, 99990001, 99990002)), ["CH000099990002", "CH000099990001"])

    def test_recent_takes_the_end(self) -> None:
        tags = rg.recent_tags(raw(*range(99990001, 99990021)))
        self.assertEqual(len(tags), 12)
        self.assertEqual((tags[0], tags[-1]), ("CH000099990009", "CH000099990020"))

    def test_recent_ends_with_last_read_animal(self) -> None:
        # Tier 1 nochmals gelesen: es ist das zuletzt gelesene
        self.assertEqual(rg.recent_tags(raw(99990001, 99990002, 99990001)), ["CH000099990002", "CH000099990001"])

    def test_tag_event_like_live(self) -> None:
        self.assertEqual(rg.tag_event("CH000099990001"), {"tag": "CH000099990001", "ear_tag": "CH99990001"})
        self.assertEqual(rg.tag_event("CH120999909010"), {"tag": "CH120999909010", "ear_tag": "CH120999909010"})

    def test_wanted_ids(self) -> None:
        self.assertEqual(rg.wanted_ids([" 2", "1", "2", ""]), ["2", "1"])


@unittest.skipUnless(FAKE.exists(), "tools/ fehlt (Container)")
class FakeDeviceTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        spec = importlib.util.spec_from_file_location("apr600_fake", FAKE)
        fake = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fake)
        self.server = await fake.serve("127.0.0.1", 0, verbose=False)
        self.port = self.server.sockets[0].getsockname()[1]

    async def asyncTearDown(self) -> None:
        self.server.close()
        await self.server.wait_closed()

    async def test_groups(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            groups = await rg.read_groups(conn)
        self.assertEqual([(g["group_id"], g["count"]) for g in groups], [("3", 11), ("4", 0), ("5", 12)])

    async def test_recent_in_one_connection(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            r = await rg.read_recent(conn)
        self.assertEqual(r["group"]["name"], "Morgen")
        self.assertEqual(len(r["tags"]), 12)
        self.assertEqual(r["tags"][0], {"tag": "CH000099990950", "ear_tag": "CH99990950"})

    async def test_group_tags(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            r = await rg.read_group_tags(conn, ["5", "99", "4", "3"])
        # Gruppe 3 hat 11 Lesungen, davon ein Tier doppelt
        self.assertEqual([(g["group_id"], len(g["tags"])) for g in r["groups"]], [("3", 10), ("4", 0), ("5", 12)])
        self.assertEqual(r["missing"], ["99"])


if __name__ == "__main__":
    unittest.main()
