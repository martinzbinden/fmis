"""Tests für tools/apr600_bruecke.py: Browser (hier ein kleiner WebSocket-Client) ↔ Brücke ↔ falsches APR600.

Aufruf aus dem Repo: python3 -m unittest tools/test_apr600_bruecke.py (nur Standardbibliothek). Alles läuft auf freien
Ports von 127.0.0.1, nie gegen ein echtes Lesegerät."""

import asyncio
import os
import signal
import socket
import struct
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import apr600_bruecke as b  # noqa: E402
import apr600_fake as fake  # noqa: E402

ORIGIN = "https://fmis.example.org"
KEY = "dGhlIHNhbXBsZSBub25jZQ=="  # Beispiel aus RFC 6455
MASK = b"\x11\x22\x33\x44"
MEMINFO = b"[XGMEMINFO]448|1000000|113|10000|0|0[XGMEMINFOOK]"


def frame(opcode: int, payload: bytes = b"", *, fin: bool = True, masked: bool = True, rsv: int = 0) -> bytes:
    """Frame, wie ihn ein Browser schickt (auf Wunsch absichtlich falsch)."""
    head = bytes([(0x80 if fin else 0) | rsv | opcode])
    bit, n = (0x80 if masked else 0), len(payload)
    if n < 126:
        head += bytes([bit | n])
    elif n < 0x10000:
        head += bytes([bit | 126]) + struct.pack("!H", n)
    else:
        head += bytes([bit | 127]) + struct.pack("!Q", n)
    return head + (MASK + bytes(c ^ MASK[i % 4] for i, c in enumerate(payload)) if masked else payload)


def request(port: int, *, drop: tuple[str, ...] = (), extra: tuple[str, ...] = (), line: str = "GET / HTTP/1.1", **changed: str) -> bytes:
    headers = {
        "Host": f"127.0.0.1:{port}", "Origin": ORIGIN, "Upgrade": "websocket", "Connection": "keep-alive, Upgrade",
        "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": KEY,
    }
    headers.update({k.replace("_", "-"): v for k, v in changed.items()})
    lines = [f"{k}: {v}" for k, v in headers.items() if k not in drop]
    return "\r\n".join([line, *lines, *extra, "", ""]).encode()


class Client:
    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.reader, self.writer = reader, writer
        self.stream = b""  # was das Lesegerät geschickt hat

    def send(self, data: bytes, opcode: int = b.OP_BINARY, **kw: object) -> None:
        self.writer.write(frame(opcode, data, **kw))

    async def frame(self) -> tuple[int, bytes]:
        b0, b1 = await self.reader.readexactly(2)
        assert b0 & 0x80 and not b1 & 0x80, "Server schickt ganze, unmaskierte Frames"
        n = b1
        if n == 126:
            (n,) = struct.unpack("!H", await self.reader.readexactly(2))
        elif n == 127:
            (n,) = struct.unpack("!Q", await self.reader.readexactly(8))
        return b0 & 0x0F, await self.reader.readexactly(n)

    async def until(self, end: bytes) -> bytes:
        """Bytestrom des Lesegeräts bis und mit `end`."""
        while end not in self.stream:
            opcode, payload = await self.frame()
            assert opcode == b.OP_BINARY, (opcode, payload)
            self.stream += payload
        head, _, self.stream = self.stream.partition(end)
        return head + end

    async def closed(self) -> tuple[int, str]:
        """Wartet auf den Abschied der Brücke: (Code, Grund)."""
        while True:
            opcode, payload = await self.frame()
            if opcode == b.OP_CLOSE:
                self.writer.close()
                return (int.from_bytes(payload[:2], "big"), payload[2:].decode()) if payload else (0, "")


class BridgeTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.received: list[str] = []  # Befehle, die beim falschen Lesegerät ankommen
        self.live: float | None = None
        self.devices: set[asyncio.StreamWriter] = set()  # offene Verbindungen beim falschen Lesegerät
        self.log: list[str] = []
        real_answer = fake.answer

        def answer(command: str) -> bytes:
            self.received.append(command)
            return real_answer(command)

        patcher = mock.patch.object(fake, "answer", answer)
        patcher.start()
        self.addCleanup(patcher.stop)

        async def device(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
            self.devices.add(writer)
            try:
                await fake.handle(reader, writer, self.live, False)
            finally:
                self.devices.discard(writer)

        self.device = await asyncio.start_server(device, "127.0.0.1", 0)
        self.bridge = b.Bridge("127.0.0.1", self.device.sockets[0].getsockname()[1], [ORIGIN], self.log.append)
        await self.bridge.start(0)
        self.writers: list[asyncio.StreamWriter] = []

    async def asyncTearDown(self) -> None:
        for writer in self.writers:
            writer.close()
        await self.bridge.stop()
        self.device.close()

    async def raw(self, data: bytes) -> tuple[asyncio.StreamReader, asyncio.StreamWriter, str]:
        """Schickt eine Anfrage; gibt Leser, Schreiber und den Antwortkopf zurück."""
        reader, writer = await asyncio.open_connection("127.0.0.1", self.bridge.port)
        self.writers.append(writer)
        writer.write(data)
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5)
        return reader, writer, head.decode()

    async def status(self, data: bytes) -> str:
        return (await self.raw(data))[2].split(" ")[1]

    async def connect(self) -> Client:
        reader, writer, head = await self.raw(request(self.bridge.port))
        self.assertTrue(head.startswith("HTTP/1.1 101 "), head)
        return Client(reader, writer)

    async def eventually(self, condition: object) -> None:
        for _ in range(200):
            if condition():
                return
            await asyncio.sleep(0.01)
        self.fail("Zustand nicht erreicht")

    async def within(self, awaitable: object) -> object:
        return await asyncio.wait_for(awaitable, 5)

    # --- Handshake und Zugang ---

    async def test_handshake(self) -> None:
        _, _, head = await self.raw(request(self.bridge.port))
        self.assertTrue(head.startswith("HTTP/1.1 101 "))
        self.assertIn("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n", head)  # Beispiel aus RFC 6455

    async def test_localhost_as_host(self) -> None:
        self.assertEqual(await self.status(request(self.bridge.port, Host=f"localhost:{self.bridge.port}")), "101")

    async def test_wrong_or_missing_origin(self) -> None:
        port = self.bridge.port
        for origin in ("https://boese.example.com", "http://fmis.example.org", "https://fmis.example.org:8443",
                       "https://fmis.example.org.example.com", "null", ""):
            self.assertEqual(await self.status(request(port, Origin=origin)), "403", origin)
        self.assertEqual(await self.status(request(port, drop=("Origin",))), "403")
        self.assertEqual(await self.status(request(port, extra=(f"Origin: {ORIGIN}",))), "400")  # doppelt
        self.assertFalse(self.devices)
        self.assertFalse(self.bridge.busy)

    async def test_wrong_host(self) -> None:
        port = self.bridge.port
        for host in (f"rebinding.example.com:{port}", "127.0.0.1", f"127.0.0.1:{port + 1}", f"127.0.0.1.example.com:{port}"):
            self.assertEqual(await self.status(request(port, Host=host)), "403", host)
        self.assertEqual(await self.status(request(port, drop=("Host",))), "403")

    async def test_not_a_websocket_request(self) -> None:
        port = self.bridge.port
        self.assertEqual(await self.status(request(port, drop=("Upgrade",))), "426")
        self.assertEqual(await self.status(request(port, Sec_WebSocket_Version="8")), "426")
        self.assertEqual(await self.status(request(port, Sec_WebSocket_Key="kurz")), "400")
        self.assertEqual(await self.status(request(port, line="GET /anderes HTTP/1.1")), "404")
        self.assertEqual(await self.status(request(port, line="POST / HTTP/1.1")), "404")
        self.assertEqual(await self.status(request(port, extra=("Kopf ohne Doppelpunkt",))), "400")
        self.assertEqual(await self.status(request(port, extra=("X-Gross: " + "x" * 40000,))), "431")

    async def test_listens_on_loopback_only(self) -> None:
        assert self.bridge._server is not None
        self.assertEqual([s.getsockname()[0] for s in self.bridge._server.sockets], ["127.0.0.1"])

    # --- Daten ---

    async def test_command_and_answer(self) -> None:
        client = await self.connect()
        client.send(b"[XGMEMINFO]")
        self.assertEqual(await self.within(client.until(b"[XGMEMINFOOK]")), MEMINFO)
        client.send(b"[XGGROUPS]")
        self.assertIn(b"[2|5|Morgen|12]", await self.within(client.until(b"[XGGROUPSOK]")))
        client.send(b"[XGGROUP|5]")
        self.assertEqual((await self.within(client.until(b"[XGGROUPOK]"))).count(b"|FDX|"), 12)
        self.assertEqual(self.received, ["XGMEMINFO", "XGGROUPS", "XGGROUP|5"])

    async def test_live_read_is_unchanged_and_not_on_the_console(self) -> None:
        self.live = 0.02
        client = await self.connect()
        first = fake.GROUPS[0][2][0]
        self.assertEqual(await self.within(client.until(b"\r\n")), fake.live_frame(first))
        client.send(b"[XGGROUP|3]")
        await self.within(client.until(b"[XGGROUPOK]"))
        self.assertNotIn(first[-8:], " ".join(self.log))

    async def test_split_command(self) -> None:
        """Ein Befehl über mehrere Nachrichten, die Frames selbst byteweise über TCP."""
        client = await self.connect()
        for part in (b"[XGMEM", b"IN", b"FO", b"][XGGR", b"OUPS]"):
            for byte in frame(b.OP_BINARY, part):
                client.writer.write(bytes([byte]))
                await client.writer.drain()
                await asyncio.sleep(0)
        await self.within(client.until(b"[XGGROUPSOK]"))
        self.assertEqual(self.received, ["XGMEMINFO", "XGGROUPS"])

    async def test_fragmented_message_with_ping_between(self) -> None:
        client = await self.connect()
        client.send(b"[XGGR", fin=False)
        client.send(b"hallo", b.OP_PING)
        client.send(b"OUP|", b.OP_CONTINUATION, fin=False)
        client.send(b"4]", b.OP_CONTINUATION)
        self.assertEqual(await self.within(client.frame()), (b.OP_PONG, b"hallo"))
        await self.within(client.until(b"[XGGROUPOK]"))
        self.assertEqual(self.received, ["XGGROUP|4"])

    async def test_forbidden_commands_do_not_reach_the_device(self) -> None:
        client = await self.connect()
        client.send(b"[XEMEM][XGGROUP|3|x][XGGROUP|][xgmeminfo][E1F|0000|0]\x02[XEMEM]")
        client.send(b"[XEMEM|1][XGMEMINFO" + b"A" * 60000 + b"][XGMEM[XGMEMINFO]")
        self.assertEqual(await self.within(client.until(b"[XGMEMINFOOK]")), MEMINFO)
        self.assertEqual(self.received, ["XGMEMINFO"])
        self.assertEqual(len([line for line in self.log if line.endswith(": XEMEM")]), 1)
        self.assertNotIn("E1F", " ".join(self.log))

    # --- Verstösse gegen das WebSocket-Protokoll ---

    async def test_protocol_errors(self) -> None:
        big = frame(b.OP_BINARY, b"x" * 40000, fin=False) + frame(b.OP_CONTINUATION, b"x" * 40000)
        for name, data, code in (
            ("ohne Maske", frame(b.OP_BINARY, b"[XGMEMINFO]", masked=False), 1002),
            ("RSV-Bit", frame(b.OP_BINARY, b"[XGMEMINFO]", rsv=0x40), 1002),
            ("unbekannter Opcode", frame(0x3), 1002),
            ("Fortsetzung ohne Anfang", frame(b.OP_CONTINUATION, b"x"), 1002),
            ("neue Nachricht mitten in einer andern", frame(b.OP_BINARY, b"x", fin=False) + frame(b.OP_BINARY, b"x"), 1002),
            ("fragmentierter Ping", frame(b.OP_PING, b"x", fin=False), 1002),
            ("zu langer Ping", frame(b.OP_PING, b"x" * 126), 1002),
            ("Text", frame(b.OP_TEXT, b"[XGMEMINFO]"), 1003),
            ("zu grosser Frame", frame(b.OP_BINARY, b"x" * (b.MAX_MESSAGE + 1)), 1009),
            ("zu grosse Nachricht aus Fragmenten", big, 1009),
            ("ungültiger Schliesscode", frame(b.OP_CLOSE, struct.pack("!H", 1005)), 1002),
        ):
            with self.subTest(name):
                client = await self.connect()
                client.writer.write(data)
                self.assertEqual((await self.within(client.closed()))[0], code)
                await self.eventually(lambda: not self.bridge.busy)
        self.assertEqual(self.received, [])

    # --- Verbindung und Freigabe ---

    async def test_second_client_is_refused(self) -> None:
        first = await self.connect()
        second = await self.connect()
        self.assertEqual(await self.within(second.closed()), (4003, "Schon eine andere Verbindung offen"))
        first.send(b"[XGMEMINFO]")  # die erste läuft weiter
        await self.within(first.until(b"[XGMEMINFOOK]"))
        self.assertEqual(len(self.devices), 1)

    async def test_released_after_close(self) -> None:
        for _ in range(3):
            client = await self.connect()
            await self.eventually(lambda: len(self.devices) == 1)
            client.send(struct.pack("!H", 1000) + b"fertig", b.OP_CLOSE)
            self.assertEqual(await self.within(client.closed()), (1000, ""))
            # Beim Abschied ist das Lesegerät schon frei: der Browser darf sofort wieder verbinden
            self.assertFalse(self.bridge.busy)
        await self.eventually(lambda: not self.devices)

    async def test_released_when_browser_vanishes(self) -> None:
        client = await self.connect()
        await self.eventually(lambda: self.devices)
        client.writer.transport.abort()
        await self.eventually(lambda: not self.devices and not self.bridge.busy)
        await self.connect()

    async def test_device_unreachable(self) -> None:
        with socket.socket() as unused:  # gebunden, aber nicht am Lauschen
            unused.bind(("127.0.0.1", 0))
            self.bridge.reader_port = unused.getsockname()[1]
            client = await self.connect()
            self.assertEqual(await self.within(client.closed()), (4001, "Lesegerät nicht erreichbar"))
        self.assertFalse(self.bridge.busy)

    async def test_connect_timeout_and_browser_leaving_meanwhile(self) -> None:
        started = asyncio.Event()

        async def never(*_: object) -> None:
            started.set()
            await asyncio.sleep(60)

        _open = asyncio.open_connection

        async def only_bridge_hangs(host: str, port: int) -> object:
            return await (never() if port == 9 else _open(host, port))

        self.bridge.reader_port = 9
        with mock.patch.object(asyncio, "open_connection", only_bridge_hangs):
            with mock.patch.object(b, "CONNECT_TIMEOUT", 0.1):
                client = await self.connect()
                self.assertEqual((await self.within(client.closed()))[0], 4001)
            started.clear()
            _, writer = await _open("127.0.0.1", self.bridge.port)
            writer.write(request(self.bridge.port))
            await self.within(started.wait())
            self.assertTrue(self.bridge.busy)
            writer.close()
            await self.eventually(lambda: not self.bridge.busy)  # lange vor Ablauf der 8 s

    async def test_device_lost(self) -> None:
        client = await self.connect()
        await self.eventually(lambda: self.devices)
        for writer in self.devices:
            writer.transport.abort()
        self.assertEqual(await self.within(client.closed()), (4002, "Verbindung zum Lesegerät verloren"))
        self.assertFalse(self.bridge.busy)

    async def test_stop_says_goodbye(self) -> None:
        client = await self.connect()
        closed = asyncio.ensure_future(client.closed())
        await self.within(self.bridge.stop())
        self.assertEqual((await self.within(closed))[0], 1001)
        await self.eventually(lambda: not self.devices)

    @unittest.skipIf(os.name == "nt", "Signale gibt es so nur unter Linux, Android und macOS")
    async def test_program_starts_and_stops_with_ctrl_c(self) -> None:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        process = await asyncio.create_subprocess_exec(
            sys.executable, b.__file__, "--leser", f"127.0.0.1:{self.bridge.reader_port}", "--erlaubt", ORIGIN,
            "--port", str(port), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
        try:
            assert process.stdout is not None
            line = await self.within(process.stdout.readline())
            self.assertIn(f"ws://127.0.0.1:{port}/", line.decode())
            self.bridge.port, own = port, self.bridge.port  # raw() auf das gestartete Programm richten
            client = await self.connect()
            self.bridge.port = own
            process.send_signal(signal.SIGINT)
            self.assertEqual((await self.within(client.closed()))[0], 1001)
            rest = (await self.within(process.stdout.read())).decode()
            self.assertEqual(await self.within(process.wait()), 0)
            self.assertIn("Brücke beendet.", rest)
            self.assertNotIn("Traceback", rest)
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()


class CommandFilterTest(unittest.TestCase):
    def test_every_split_gives_the_same(self) -> None:
        data = b"\r\n[XGMEMINFO]\r\n[XEMEM][XGGROUP|12]x[XGGROUPS]"
        for size in range(1, len(data) + 1):
            commands, out = b.CommandFilter(), b""
            for i in range(0, len(data), size):
                out += commands.feed(data[i : i + size])[0]
            self.assertEqual(out, b"[XGMEMINFO][XGGROUP|12][XGGROUPS]", size)

    def test_only_exact_commands(self) -> None:
        for text in ("XGMEMINFO|1", "XGGROUPS|", "XGGROUP", "XGGROUP|", "XGGROUP|a", "XGGROUP|1|2", "XGGROUP|-1", "XGGROUP|1\n",
                     "XGGROUP|12345678901", "XGGROUPX|1", " XGMEMINFO", "", "XGMEMA", "XGDB"):
            allowed, rejected = b.CommandFilter().feed(f"[{text}]".encode())
            self.assertEqual((allowed, len(rejected)), (b"", 1), text)

    def test_buffer_is_limited(self) -> None:
        commands = b.CommandFilter()
        commands.feed(b"[" + b"A" * 1_000_000)
        self.assertIsNone(commands._buf)

    def test_names_never_show_arguments(self) -> None:
        self.assertEqual(b.CommandFilter().feed(b"[XSLINK|0756000099990901][E0ABC|CH99990901|0]")[1],
                         ["XSLINK", b.CommandFilter.UNKNOWN])


class ArgumentTest(unittest.TestCase):
    def test_reader(self) -> None:
        self.assertEqual(b.parse_reader("192.0.2.10"), ("192.0.2.10", 2010))
        self.assertEqual(b.parse_reader("192.0.2.10:2020"), ("192.0.2.10", 2020))
        for text in ("", "leser", "192.0.2", "192.0.2.10:", "192.0.2.10:0", "192.0.2.10:70000", "192.0.2.10:20 10"):
            with self.assertRaises(ValueError, msg=text):
                b.parse_reader(text)

    def test_origin(self) -> None:
        for text, origin in (("https://FMIS.example.org/", ORIGIN), ("https://fmis.example.org:443", ORIGIN),
                             ("https://fmis.example.org:8443", "https://fmis.example.org:8443"),
                             ("http://localhost:5173", "http://localhost:5173")):
            self.assertEqual(b.normalize_origin(text), origin)
        for text in ("", "*", "null", "fmis.example.org", "http://fmis.example.org", "https://*.example.org", "https://",
                     "https://fmis.example.org/pfad", "https://name@localhost", "https://fmis.example.org:abc", "https://["):
            with self.assertRaisesRegex(ValueError, "Adresse", msg=text):
                b.normalize_origin(text)

    def test_at_least_one_origin(self) -> None:
        with self.assertRaises(ValueError):
            b.Bridge("127.0.0.1", 2010, [])

    def test_mask(self) -> None:
        for n in (0, 1, 3, 4, 5, 1000):
            data = os.urandom(n)
            self.assertEqual(b.apply_mask(data, MASK), bytes(c ^ MASK[i % 4] for i, c in enumerate(data)))


if __name__ == "__main__":
    unittest.main()
