"""Tests für tools/apr600_fake.py: das falsche Gerät über die echten Client-Funktionen abfragen (agrident.py).

Aufruf aus dem Repo: python3 -m unittest tools/test_apr600_fake.py (nur Standardbibliothek)."""

import asyncio
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import apr600_fake as fake  # noqa: E402
from core.backend.fmis_core.agrident import (  # noqa: E402
    ReaderError,
    acquire_reader,
    parse_pool_list,
    parse_pool_records,
    reader_tag_candidates,
)


class FakeReaderTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.server = await fake.serve("127.0.0.1", 0, verbose=False)
        self.port = self.server.sockets[0].getsockname()[1]

    async def asyncTearDown(self) -> None:
        self.server.close()
        await self.server.wait_closed()

    async def test_handshake(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            self.assertEqual(await conn.send_command("XGMEMINFO"), "448|1000000|113|10000|0|0")

    async def test_groups_and_records(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            groups = parse_pool_list(await conn.send_command("XGGROUPS"))
            self.assertEqual([(g["group_id"], g["name"], g["count"]) for g in groups], [("3", "Abend", 11), ("4", "Leer", 0), ("5", "Morgen", 12)])
            records = parse_pool_records(await conn.send_command("XGGROUP", "5"))
            self.assertEqual(len(records), 12)
            self.assertEqual(records[0][0], "CH000099990950")
            # passt zum Testtier CH11399990950x (dev_seed)
            self.assertEqual(reader_tag_candidates(records[0][0]), ("CH99990950", "99990950"))
            abend = parse_pool_records(await conn.send_command("XGGROUP", "3"))
            self.assertEqual(len(abend), 11)
            self.assertIn("CH120999909010", [t for t, _ in abend])  # Kuh CH1209999… aus dev_seed
            self.assertEqual(parse_pool_records(await conn.send_command("XGGROUP", "4")), [])

    async def test_unknown_group_is_error(self) -> None:
        async with acquire_reader("127.0.0.1", self.port) as conn:
            with self.assertRaises(ReaderError):
                await conn.send_command("XGGROUP", "99")

    async def test_live_read(self) -> None:
        server = await fake.serve("127.0.0.1", 0, live=0.05, verbose=False)
        port = server.sockets[0].getsockname()[1]
        try:
            async with acquire_reader("127.0.0.1", port) as conn:
                tag = await asyncio.wait_for(conn.live_reads().__anext__(), timeout=2)
            self.assertEqual(tag, "CH000099990901")
        finally:
            server.close()
            await server.wait_closed()


if __name__ == "__main__":
    unittest.main()
