#!/usr/bin/env python3
"""Brücke zwischen Browser und Ohrmarken-Lesegerät APR600 auf demselben Gerät (Versuch, nur Standardbibliothek).

Das Lesegerät ist ein TCP-Server (Port 2010) im eigenen WLAN oder im Hotspot des Handys. Ein Browser kann kein TCP
öffnen, wohl aber einen WebSocket auf 127.0.0.1. Dieses Programm läuft darum auf dem Handy (Termux) oder Laptop neben
dem Browser und reicht die Bytes durch:

    Browser  —  ws://127.0.0.1:2011/  —  apr600_bruecke.py  —  TCP <Lesegerät>:2010

Schnittstelle zum Browser: binäre Nachrichten = reiner Bytestrom in beide Richtungen, kein eigenes Protokoll. Die
Nachrichtengrenzen haben keine Bedeutung. Schliesscodes:
- 4001 Lesegerät nicht erreichbar
- 4002 Verbindung zum Lesegerät verloren
- 4003 schon eine andere Verbindung offen (das Gerät lässt nur eine zu)
Der WebSocket gilt erst als offen, wenn das Lesegerät geantwortet hat oder feststeht, dass es nicht erreichbar ist
(höchstens 8 s); dann kommt gleich nach dem Öffnen der Code 4001.

Sicherheit:
- Lauscht nur auf 127.0.0.1, andere Adressen sind nicht vorgesehen.
- Nur Seiten aus der Positivliste (`--erlaubt`) dürfen verbinden (Origin), und der Host-Kopf muss 127.0.0.1 oder
  localhost mit dem Port der Brücke sein (gegen DNS-Rebinding). Das schützt vor fremden Webseiten, nicht vor anderen
  Programmen auf demselben Gerät: die können einen Origin frei erfinden.
- Zum Lesegerät gehen nur die lesenden Befehle [XGMEMINFO], [XGGROUPS] und [XGGROUP|<Ziffern>]. Alles andere wird
  verworfen und je Befehl einmal auf der Konsole vermerkt. Vom Lesegerät zum Browser geht alles unverändert.
- Gelesene Ohrmarken erscheinen nie auf der Konsole.

Am echten Gerät ungeprüft; getestet gegen tools/apr600_fake.py.

Aufruf:  python3 apr600_bruecke.py --leser 192.0.2.10[:2010] --erlaubt https://fmis.example.org [--port 2011]
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import binascii
import hashlib
import ipaddress
import re
import signal
import socket
import struct
import sys
from collections.abc import Callable, Iterable
from urllib.parse import urlsplit

BIND = "127.0.0.1"  # absichtlich fest: die Brücke ist nur für den Browser auf demselben Gerät da
READER_PORT = 2010
BRIDGE_PORT = 2011

CONNECT_TIMEOUT = 8.0  # wie agrident.py
HANDSHAKE_TIMEOUT = 5.0
CLOSE_TIMEOUT = 2.0  # so lange auf die Gegenseite warten, dann hart trennen
LOST_AFTER = 20  # Sekunden ohne Lebenszeichen, bis das Betriebssystem das Lesegerät als weg meldet

MAX_HEADER = 16 * 1024
MAX_MESSAGE = 64 * 1024
MAX_PENDING = 256 * 1024  # ungesendete Bytes je Richtung
MAX_COMMAND = 32  # Zeichen zwischen den Klammern; der längste erlaubte Befehl hat 18

CLOSE_UNREACHABLE = (4001, "Lesegerät nicht erreichbar")
CLOSE_LOST = (4002, "Verbindung zum Lesegerät verloren")
CLOSE_BUSY = (4003, "Schon eine andere Verbindung offen")
CLOSE_SHUTDOWN = (1001, "Brücke wird beendet")

OP_CONTINUATION, OP_TEXT, OP_BINARY, OP_CLOSE, OP_PING, OP_PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA
_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"  # fester Wert aus RFC 6455

_ALLOWED_COMMAND_RE = re.compile(rb"XGMEMINFO|XGGROUPS|XGGROUP\|[0-9]{1,10}")
_COMMAND_NAME_RE = re.compile(rb"[A-Z]{2,16}")


# --- Befehle vom Browser -------------------------------------------------------------------


class CommandFilter:
    """Lässt aus dem Bytestrom des Browsers nur ganze, erlaubte Befehle durch.

    Befehle dürfen beliebig zerstückelt ankommen. Weitergegeben wird erst ein vollständiger Befehl, nie ein Teil davon;
    was nicht dazugehört, wird verworfen und als Name gemeldet (ohne Argumente, darin könnten Ohrmarken stehen)."""

    UNKNOWN = "unbekannte Daten"

    def __init__(self) -> None:
        self._buf: bytearray | None = None  # Inhalt seit der letzten «[», None ausserhalb eines Befehls

    def feed(self, data: bytes) -> tuple[bytes, list[str]]:
        """Gibt (erlaubte Befehle als Bytes, Namen des Verworfenen) zurück."""
        allowed = bytearray()
        rejected: list[str] = []

        def reject(name: str) -> None:
            if name not in rejected:
                rejected.append(name)

        for byte in data:
            if byte == 0x5B:  # [
                if self._buf is not None:
                    reject(self._name(self._buf))
                self._buf = bytearray()
            elif self._buf is None:
                if byte not in b"\r\n":
                    reject(self.UNKNOWN)
            elif byte == 0x5D:  # ]
                command = bytes(self._buf)
                self._buf = None
                if _ALLOWED_COMMAND_RE.fullmatch(command):
                    allowed += b"[" + command + b"]"
                else:
                    reject(self._name(command))
            else:
                self._buf.append(byte)
                if len(self._buf) > MAX_COMMAND:
                    reject(self._name(self._buf))
                    self._buf = None  # der Rest bis zur nächsten «[» wird verworfen
        return bytes(allowed), rejected

    def _name(self, command: bytes | bytearray) -> str:
        name = bytes(command).split(b"|", 1)[0]
        # Nur Buchstaben: Link-Listen-Einträge ([E<hex>|…]) tragen die Ohrmarke im ersten Feld
        return name.decode("ascii") if _COMMAND_NAME_RE.fullmatch(name) else self.UNKNOWN


# --- WebSocket (RFC 6455) ------------------------------------------------------------------


class HttpError(Exception):
    """Anfrage vor dem Umschalten auf WebSocket abgelehnt."""

    def __init__(self, status: str, text: str, headers: tuple[str, ...] = ()) -> None:
        super().__init__(text)
        self.status, self.text, self.headers = status, text, headers


class ProtocolError(Exception):
    """Verstoss gegen RFC 6455; `code` ist der Schliesscode."""

    def __init__(self, code: int, reason: str) -> None:
        super().__init__(reason)
        self.code, self.reason = code, reason


def accept_key(key: str) -> str:
    return base64.b64encode(hashlib.sha1((key + _WS_GUID).encode("ascii")).digest()).decode("ascii")


def encode_frame(opcode: int, payload: bytes = b"") -> bytes:
    """Ein ganzer Frame vom Server zum Browser (unmaskiert, wie vorgeschrieben)."""
    n = len(payload)
    if n < 126:
        head = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 0x10000:
        head = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    return head + payload


def apply_mask(payload: bytes, mask: bytes) -> bytes:
    n = len(payload)
    key = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(payload, "big") ^ int.from_bytes(key, "big")).to_bytes(n, "big")


async def read_frame(reader: asyncio.StreamReader) -> tuple[bool, int, bytes]:
    """Liest einen Frame vom Browser: (FIN, Opcode, Inhalt ohne Maske)."""
    b0, b1 = await reader.readexactly(2)
    fin, opcode, length = bool(b0 & 0x80), b0 & 0x0F, b1 & 0x7F
    if b0 & 0x70:
        raise ProtocolError(1002, "Erweiterungen nicht vereinbart")
    if not b1 & 0x80:
        raise ProtocolError(1002, "Frame ohne Maske")
    if opcode not in (OP_CONTINUATION, OP_TEXT, OP_BINARY, OP_CLOSE, OP_PING, OP_PONG):
        raise ProtocolError(1002, "Unbekannter Opcode")
    if opcode >= OP_CLOSE and (not fin or length > 125):
        raise ProtocolError(1002, "Ungültiger Steuer-Frame")
    if length == 126:
        (length,) = struct.unpack("!H", await reader.readexactly(2))
    elif length == 127:
        (length,) = struct.unpack("!Q", await reader.readexactly(8))
    if length > MAX_MESSAGE:
        raise ProtocolError(1009, "Nachricht zu gross")
    mask = await reader.readexactly(4)
    return fin, opcode, apply_mask(await reader.readexactly(length), mask)


async def read_request(reader: asyncio.StreamReader) -> tuple[str, dict[str, list[str]]]:
    """Liest die HTTP-Anfrage: (Anfragezeile, Köpfe klein geschrieben → Werte)."""
    try:
        raw = await reader.readuntil(b"\r\n\r\n")
    except asyncio.LimitOverrunError:
        raise HttpError("431 Request Header Fields Too Large", "Anfrage zu gross") from None
    first, *lines = raw.decode("latin-1")[:-4].split("\r\n")
    headers: dict[str, list[str]] = {}
    for line in lines:
        name, sep, value = line.partition(":")
        if not sep or not re.fullmatch(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+", name):
            raise HttpError("400 Bad Request", "Ungültiger Kopf")
        headers.setdefault(name.lower(), []).append(value.strip(" \t"))
    return first, headers


def _single(headers: dict[str, list[str]], name: str) -> str:
    """Wert eines Kopfs, der höchstens einmal vorkommen darf («» wenn er fehlt)."""
    values = headers.get(name, [])
    if len(values) > 1:
        raise HttpError("400 Bad Request", f"Kopf {name} mehrfach")
    return values[0] if values else ""


def _tokens(headers: dict[str, list[str]], name: str) -> set[str]:
    return {t.strip().lower() for value in headers.get(name, []) for t in value.split(",")}


def normalize_origin(text: str) -> str:
    """`https://FMIS.example.org/` → `https://fmis.example.org`, so wie der Browser den Origin schickt.
    ValueError, wenn es keine blosse Adresse ist. http nur für diesen Rechner (Entwicklung)."""
    try:
        parts = urlsplit(text.strip())
        host, number = parts.hostname or "", parts.port
    except ValueError:
        raise ValueError("Adresse in der Form https://fmis.example.org erwartet") from None
    if not re.fullmatch(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?", host):
        raise ValueError("Adresse in der Form https://fmis.example.org erwartet")
    if parts.path not in ("", "/") or parts.query or parts.fragment or "@" in parts.netloc:
        raise ValueError("nur die Adresse ohne Pfad angeben, z.B. https://fmis.example.org")
    local = host in ("localhost", "127.0.0.1") or host.endswith(".localhost")
    if parts.scheme != "https" and not (parts.scheme == "http" and local):
        raise ValueError("Adresse muss mit https:// beginnen")
    default = 443 if parts.scheme == "https" else 80
    port = "" if number in (None, default) else f":{number}"
    return f"{parts.scheme}://{host}{port}"


# --- Brücke --------------------------------------------------------------------------------


def _say(text: str) -> None:
    print(text, flush=True)


async def _cancel(*tasks: asyncio.Task) -> None:
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


async def _close(writer: asyncio.StreamWriter, timeout: float) -> None:
    """Schliesst eine TCP-Verbindung; hängt die Gegenseite, wird nach `timeout` hart getrennt."""
    writer.close()
    try:
        await asyncio.wait_for(writer.wait_closed(), timeout)
    except (asyncio.TimeoutError, OSError):
        pass
    finally:
        writer.transport.abort()


def _watch_connection(sock: socket.socket) -> None:
    """Ein Lesegerät, das aus dem WLAN verschwindet, verabschiedet sich nicht. SO_KEEPALIVE allein meldet das je nach
    Betriebssystem erst nach zwei Stunden, darum kürzere Fristen, wo es sie gibt (Linux, Android)."""
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    for name, value in (
        ("TCP_KEEPIDLE", LOST_AFTER // 2),
        ("TCP_KEEPINTVL", LOST_AFTER // 4),
        ("TCP_KEEPCNT", 2),
        ("TCP_USER_TIMEOUT", LOST_AFTER * 1000),
    ):
        option = getattr(socket, name, None)
        if option is not None:
            try:
                sock.setsockopt(socket.IPPROTO_TCP, option, value)
            except OSError:
                pass


class Bridge:
    def __init__(self, reader_host: str, reader_port: int, allowed: Iterable[str], say: Callable[[str], None] = _say) -> None:
        self.reader_host, self.reader_port = reader_host, reader_port
        self.allowed = frozenset(normalize_origin(a) for a in allowed)
        if not self.allowed:
            raise ValueError("mindestens eine erlaubte Adresse nötig")
        self.port = 0
        self.busy = False  # genau eine Verbindung zum Lesegerät aufs Mal
        self._say = say
        self._noted: set[str] = set()
        self._server: asyncio.base_events.Server | None = None
        self._tasks: set[asyncio.Task] = set()

    async def start(self, port: int) -> None:
        self._server = await asyncio.start_server(self._handle, BIND, port, limit=MAX_HEADER)
        self.port = self._server.sockets[0].getsockname()[1]

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
        await _cancel(*self._tasks)

    def _note_once(self, text: str) -> None:
        """Vermerk auf der Konsole, jeder Text nur einmal (begrenzt, damit eine Seite sie nicht füllen kann)."""
        if text not in self._noted and len(self._noted) < 50:
            self._noted.add(text)
            self._say(text)

    # --- eine Browser-Verbindung ---

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        task = asyncio.current_task()
        assert task is not None
        self._tasks.add(task)
        try:
            try:
                key = await asyncio.wait_for(self._check_request(reader), HANDSHAKE_TIMEOUT)
            except HttpError as exc:
                body = f"{exc.text}\n".encode()
                head = [f"HTTP/1.1 {exc.status}", "Content-Type: text/plain; charset=utf-8", f"Content-Length: {len(body)}",
                        "Connection: close", *exc.headers]
                writer.write("\r\n".join([*head, "", ""]).encode("ascii") + body)
                return
            await self._session(reader, writer, key)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, OSError):
            pass  # Browser weg
        except asyncio.CancelledError:
            pass  # Brücke wird beendet, _session hat schon aufgeräumt
        finally:
            self._tasks.discard(task)
            await _close(writer, CLOSE_TIMEOUT)

    async def _check_request(self, reader: asyncio.StreamReader) -> str:
        """Prüft die Anfrage und gibt den Sec-WebSocket-Key zurück."""
        first, headers = await read_request(reader)
        if _single(headers, "host").lower() not in (f"127.0.0.1:{self.port}", f"localhost:{self.port}"):
            self._note_once("Anfrage mit falschem Host-Kopf abgelehnt.")
            raise HttpError("403 Forbidden", "Host nicht erlaubt")
        origin = _single(headers, "origin")
        if origin not in self.allowed:
            shown = ascii(origin[:100]) if origin else "ohne Absender (Origin)"
            self._note_once(f"Abgelehnt: Anfrage von {shown}. Erlaubt sind nur die Adressen aus --erlaubt.")
            raise HttpError("403 Forbidden", "Diese Seite ist nicht erlaubt (--erlaubt)")
        if first != "GET / HTTP/1.1":
            raise HttpError("404 Not Found", "Nur GET / als WebSocket")
        if "websocket" not in _tokens(headers, "upgrade") or "upgrade" not in _tokens(headers, "connection"):
            raise HttpError("426 Upgrade Required", "Nur WebSocket", ("Upgrade: websocket",))
        if _single(headers, "sec-websocket-version") != "13":
            raise HttpError("426 Upgrade Required", "Nur WebSocket-Version 13", ("Sec-WebSocket-Version: 13",))
        key = _single(headers, "sec-websocket-key")
        try:
            valid = len(base64.b64decode(key, validate=True)) == 16
        except (binascii.Error, ValueError):
            valid = False
        if not valid:
            raise HttpError("400 Bad Request", "Sec-WebSocket-Key ungültig")
        return key

    async def _session(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, key: str) -> None:
        accept = (
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept_key(key)}\r\n\r\n"
        ).encode("ascii")
        if self.busy:
            self._say("Zweite Verbindung abgelehnt: Es ist schon ein Browser-Fenster mit dem Lesegerät verbunden.")
            writer.write(accept)
            await self._say_goodbye(reader, writer, CLOSE_BUSY)
            return

        self.busy = True
        device: tuple[asyncio.StreamReader, asyncio.StreamWriter] | None = None
        goodbye: tuple[int, str] | None = None
        accepted = False
        try:
            try:
                device = await self._connect_reader(reader)
                writer.write(accept)
                accepted = True
                if device is None:
                    self._say(f"Lesegerät {self.reader_host}:{self.reader_port} nicht erreichbar.")
                    goodbye = CLOSE_UNREACHABLE
                else:
                    self._say("Browser und Lesegerät verbunden.")
                    goodbye = await self._relay(reader, writer, *device)
            except asyncio.CancelledError:
                goodbye = CLOSE_SHUTDOWN
                raise
            finally:
                # Zuerst das Lesegerät freigeben, dann dem Browser antworten: er darf sofort wieder verbinden
                if device is not None:
                    await _close(device[1], 1.0)
                    lost = " (Verbindung zum Lesegerät verloren)" if goodbye == CLOSE_LOST else ""
                    self._say(f"Getrennt{lost}, Lesegerät wieder frei.")
        finally:
            self.busy = False
            if accepted and goodbye is not None:
                await self._say_goodbye(reader, writer, goodbye)

    async def _connect_reader(
        self, browser: asyncio.StreamReader
    ) -> tuple[asyncio.StreamReader, asyncio.StreamWriter] | None:
        """Verbindet mit dem Lesegerät; None, wenn es nicht erreichbar ist. Geht der Browser vorher weg, wird der
        Versuch abgebrochen (ConnectionError), damit er das Lesegerät nicht weiter belegt."""
        connect = asyncio.ensure_future(asyncio.open_connection(self.reader_host, self.reader_port))
        # Vor der Antwort 101 darf der Browser nichts senden: was hier kommt, ist das Ende der Verbindung
        gone = asyncio.ensure_future(browser.read(1))
        used = False
        try:
            await asyncio.wait({connect, gone}, timeout=CONNECT_TIMEOUT, return_when=asyncio.FIRST_COMPLETED)
            if gone.done():
                raise ConnectionError("Browser weg")
            if not connect.done() or connect.exception() is not None:
                return None
            reader, writer = connect.result()
            _watch_connection(writer.get_extra_info("socket"))
            used = True
            return reader, writer
        finally:
            await _cancel(connect, gone)
            if not used and not connect.cancelled() and connect.exception() is None:
                connect.result()[1].transport.abort()  # im letzten Moment doch noch verbunden

    async def _relay(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter,
        dev_reader: asyncio.StreamReader, dev_writer: asyncio.StreamWriter,
    ) -> tuple[int, str] | None:
        """Reicht durch, bis eine Seite aufhört; gibt den Schliesscode zurück (None: Browser ohne Abschied weg)."""
        from_browser = asyncio.ensure_future(self._from_browser(reader, writer, dev_writer))
        from_device = asyncio.ensure_future(self._from_device(dev_reader, writer))
        try:
            await asyncio.wait({from_browser, from_device}, return_when=asyncio.FIRST_COMPLETED)
            return from_browser.result() if from_browser.done() else from_device.result()
        finally:
            await _cancel(from_browser, from_device)

    async def _from_device(self, dev_reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> tuple[int, str] | None:
        while True:
            try:
                data = await dev_reader.read(4096)
            except OSError:
                data = b""
            if not data:
                return CLOSE_LOST
            try:
                writer.write(encode_frame(OP_BINARY, data))
                await writer.drain()
            except OSError:
                return None

    async def _from_browser(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, dev_writer: asyncio.StreamWriter
    ) -> tuple[int, str] | None:
        commands = CommandFilter()
        message: bytearray | None = None  # angefangene, fragmentierte Nachricht
        try:
            while True:
                fin, opcode, payload = await read_frame(reader)
                if opcode == OP_CLOSE:
                    return self._answer_close(payload)
                if opcode == OP_PING:
                    if writer.transport.get_write_buffer_size() < MAX_PENDING:
                        writer.write(encode_frame(OP_PONG, payload))
                    continue
                if opcode == OP_PONG:
                    continue
                if opcode == OP_TEXT:
                    raise ProtocolError(1003, "Nur binäre Nachrichten")
                if (opcode == OP_CONTINUATION) != (message is not None):
                    raise ProtocolError(1002, "Fragmente in falscher Reihenfolge")
                message = (message or bytearray()) + payload
                if len(message) > MAX_MESSAGE:
                    raise ProtocolError(1009, "Nachricht zu gross")
                if not fin:
                    continue
                allowed, rejected = commands.feed(message)
                message = None
                for name in rejected:
                    self._note_once(f"Verworfen, nicht ans Lesegerät geschickt: {name}")
                if allowed:
                    # Nicht auf das Lesegerät warten, sonst bliebe ein Abschied des Browsers unbemerkt
                    dev_writer.write(allowed)
                    if dev_writer.transport.get_write_buffer_size() > MAX_PENDING:
                        return CLOSE_LOST
        except ProtocolError as exc:
            self._note_once(f"Browser hält sich nicht an das WebSocket-Protokoll: {exc.reason}")
            return exc.code, exc.reason
        except (asyncio.IncompleteReadError, OSError):
            return None

    @staticmethod
    def _answer_close(payload: bytes) -> tuple[int, str]:
        """Antwort auf den Abschied des Browsers: gleicher Code zurück (0: ohne Code)."""
        if not payload:
            return 0, ""
        code = int.from_bytes(payload[:2], "big") if len(payload) >= 2 else 0
        if code in (1000, 1001, 1002, 1003, *range(1007, 1015)) or 3000 <= code <= 4999:
            return code, ""
        return 1002, "Ungültiger Schliesscode"

    @staticmethod
    async def _say_goodbye(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, goodbye: tuple[int, str]) -> None:
        """Schickt den Schliesscode und wartet kurz, bis der Browser seinerseits geschlossen hat. Ohne das Warten könnte
        ein hartes Trennen (RST) den Code unterwegs verwerfen."""
        code, reason = goodbye

        async def finish() -> None:
            writer.write(encode_frame(OP_CLOSE, struct.pack("!H", code) + reason.encode() if code else b""))
            writer.write_eof()
            while await reader.read(4096):
                pass

        try:
            await asyncio.wait_for(finish(), CLOSE_TIMEOUT)
        except (asyncio.TimeoutError, OSError):
            pass


# --- Aufruf --------------------------------------------------------------------------------


def parse_reader(text: str) -> tuple[str, int]:
    """`192.0.2.10` oder `192.0.2.10:2010` → (Adresse, Port)."""
    host, sep, port = text.strip().partition(":")
    try:
        address = str(ipaddress.IPv4Address(host))
    except ValueError:
        raise ValueError("IP-Adresse des Lesegeräts erwartet, z.B. 192.0.2.10 oder 192.0.2.10:2010") from None
    if not sep:
        return address, READER_PORT
    if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
        raise ValueError("Port des Lesegeräts muss zwischen 1 und 65535 liegen")
    return address, int(port)


def parse_bridge_port(text: str) -> int:
    if not re.fullmatch(r"[0-9]{4,5}", text) or not 1024 <= int(text) <= 65535:
        raise ValueError("Port muss zwischen 1024 und 65535 liegen")
    return int(text)


def _argument(parse: Callable[[str], object]) -> Callable[[str], object]:
    """argparse zeigt bei ValueError nur «invalid value»; so kommt der deutsche Grund durch."""

    def convert(text: str) -> object:
        try:
            return parse(text)
        except ValueError as exc:
            raise argparse.ArgumentTypeError(f"«{text}»: {exc}") from None

    return convert


async def run(bridge: Bridge, port: int) -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except (NotImplementedError, RuntimeError):
            pass  # Windows: dort beendet KeyboardInterrupt das Programm
    await bridge.start(port)
    _say(f"Brücke bereit auf ws://{BIND}:{bridge.port}/ für das Lesegerät {bridge.reader_host}:{bridge.reader_port}.")
    _say(f"Erlaubt: {', '.join(sorted(bridge.allowed))}")
    _say("Das Lesegerät wird erst verbunden, wenn der Browser verbindet. Beenden mit Strg+C.")
    try:
        await stop.wait()
    finally:
        await bridge.stop()


def main() -> None:
    ap = argparse.ArgumentParser(description="Brücke zwischen Browser und Ohrmarken-Lesegerät APR600 auf demselben Gerät")
    ap.add_argument("--leser", required=True, type=_argument(parse_reader), metavar="IP[:PORT]",
                    help=f"Adresse des Lesegeräts, Port ohne Angabe {READER_PORT}")
    ap.add_argument("--erlaubt", required=True, action="append", type=_argument(normalize_origin), metavar="https://…",
                    help="Adresse der FMIS-Seite, die verbinden darf (mehrfach möglich)")
    ap.add_argument("--port", type=_argument(parse_bridge_port), default=BRIDGE_PORT,
                    help=f"Port der Brücke auf {BIND}, ohne Angabe {BRIDGE_PORT}")
    a = ap.parse_args()
    try:
        asyncio.run(run(Bridge(*a.leser, a.erlaubt), a.port))
    except KeyboardInterrupt:
        pass
    except OSError as exc:
        sys.exit(f"Port {a.port} auf {BIND} lässt sich nicht öffnen (läuft die Brücke schon?): {exc}")
    _say("Brücke beendet.")


if __name__ == "__main__":
    main()
