#!/usr/bin/env python3
"""Falsches APR600-Lesegerät für lokale Tests (nur Standardbibliothek).

Verhält sich nur so weit wie das echte Gerät, wie FMIS es braucht und wie es im Code belegt ist
(core/backend/fmis_core/agrident.py, test_agrident_pools.py):

- Befehle kommen als `[BEFEHL|arg1|...]` ohne Zeilenende. Antwort: Echo `[BEFEHL]`, Text, `[BEFEHLOK]`;
  unbekannte Befehle: `[BEFEHLERROR]`.
- `XGMEMINFO` (Handshake und Keep-alive): `448|1000000|113|10000|0|0` (wie am Gerät beobachtet).
- `XGGROUPS`: je Gruppe eine Zeile `[Index|Kennung|Name|Anzahl]`, Zeilen mit CRLF getrennt.
- `XGGROUP|<Kennung>`: Echo `[XGGROUP|<Kennung>]`, dann je Lesung `[Nr|ddmmyyyy|hhmmss|0|0|FDX|0756…|Zusatz|]`.
- Mit `--live SEK` zusätzlich alle SEK Sekunden eine Live-Lesung: STX + 34 Zeichen + CRLF. FMIS liest daraus nur die
  Zeichen 10–22 (nationale Nummer); der Rest des ISO-24631-Formats ist hier mit Nullen gefüllt und nicht belegt.

Nicht nachgebildet: XGMEM, XGDB*, Link-Listen, Aufgaben, das Verhalten bei mehreren Verbindungen.

Die Transponder passen zu den Testtieren von modules/dairy/backend/app/dev_seed.py (Schafe CH1139999…, Kühe CH1209999…);
dazu ein paar erfundene, die zu keinem Tier passen. Alle Nummern erfunden.

Aufruf:  python3 tools/apr600_fake.py --port 2010 [--bind 0.0.0.0] [--live 15]
Dann in FMIS (Verwaltung → Module → Ohrmarkenleser) Adresse und Port dieses Rechners eintragen; aus einem Container
heraus ist das meist nicht 127.0.0.1, dafür `--bind 0.0.0.0`.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime


def _sheep(n: int) -> str:
    """Schaf aus dev_seed (_tag(n) = CH1139999nnnn0): Gerät liefert 0756 + 0000 + die 8 Ziffern des Kerns."""
    return f"07560000{9999:04d}{n:04d}"


def _cow(n: int) -> str:
    """Kuh aus dev_seed (CH1209999nnnn0): die lange Form ist schon 12 Ziffern, Gerät liefert 0756 + diese."""
    return f"0756120{9999:04d}{n:04d}0"


# (Kennung, Name, Transponder in Lesereihenfolge). Die letzte ist die neueste.
GROUPS: list[tuple[str, str, list[str]]] = [
    # 11 Lesungen: drei Schafe 991–993, drei Kühe 981–983, fünf Lämmer, eines davon zweimal gelesen
    ("3", "Abend", [_sheep(901), _sheep(902), _sheep(903), _cow(901), _cow(902), _cow(903),
                    _sheep(951), _sheep(953), _sheep(955), _sheep(953), _sheep(957)]),
    ("4", "Leer", []),
    # 12 Lesungen: die Mütter 9500–9510 (dev_seed Nummern 950, 952, …) und ein unbekanntes Tier
    ("5", "Morgen", [_sheep(950 + 2 * i) for i in range(11)] + ["0756000099998880"]),
]


def groups_text() -> str:
    return "\r\n".join(f"[{i}|{gid}|{name}|{len(tags)}]" for i, (gid, name, tags) in enumerate(GROUPS))


def group_text(gid: str) -> str | None:
    for g, _name, tags in GROUPS:
        if g == gid:
            now = datetime.now()
            rows = [f"[XGGROUP|{gid}]"]
            for nr, tag in enumerate(tags):
                rows.append(f"[{nr}|{now:%d%m%Y}|{now:%H%M}{nr % 60:02d}|0|0|FDX|{tag}||]")
            return "\r\n".join(rows)
    return None


def answer(frame: str) -> bytes:
    """Antwort auf einen Befehl `BEFEHL|arg…` (ohne Klammern)."""
    parts = frame.split("|")
    cmd, args = parts[0], parts[1:]
    if cmd == "XGMEMINFO":
        return b"[XGMEMINFO]448|1000000|113|10000|0|0[XGMEMINFOOK]"
    if cmd == "XGGROUPS":
        return f"[XGGROUPS]\r\n{groups_text()}\r\n[XGGROUPSOK]".encode("ascii")
    if cmd == "XGGROUP" and args:
        text = group_text(args[0])
        if text is not None:
            return f"{text}\r\n[XGGROUPOK]".encode("ascii")
    return f"[{cmd}ERROR]".encode("ascii", errors="replace")


def live_frame(tag: str) -> bytes:
    """Live-Lesung: STX + 34 Zeichen + CRLF; FMIS nimmt die Zeichen 10–22 als nationale Nummer (12 Ziffern)."""
    national = tag[-12:]
    payload = ("0" * 10 + national).ljust(34, "0")
    return b"\x02" + payload.encode("ascii") + b"\r\n"


async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, live: float | None, verbose: bool) -> None:
    peer = writer.get_extra_info("peername")
    if verbose:
        print(f"verbunden: {peer}", flush=True)

    async def live_loop() -> None:
        tags = [t for _g, _n, ts in GROUPS for t in ts]
        i = 0
        while live and tags:
            await asyncio.sleep(live)
            writer.write(live_frame(tags[i % len(tags)]))
            await writer.drain()
            i += 1

    live_task = asyncio.create_task(live_loop()) if live else None
    buf = ""
    try:
        while True:
            data = await reader.read(4096)
            if not data:
                break
            buf += data.decode("latin-1")
            while "[" in buf and "]" in buf[buf.index("["):]:
                start = buf.index("[")
                end = buf.index("]", start)
                frame = buf[start + 1 : end]
                buf = buf[end + 1 :]
                if verbose:
                    print(f"< [{frame}]", flush=True)
                writer.write(answer(frame))
                await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        if live_task:
            live_task.cancel()
        writer.close()
        if verbose:
            print(f"getrennt: {peer}", flush=True)


async def serve(bind: str, port: int, live: float | None = None, verbose: bool = True) -> asyncio.base_events.Server:
    return await asyncio.start_server(lambda r, w: handle(r, w, live, verbose), bind, port)


def main() -> None:
    ap = argparse.ArgumentParser(description="Falsches APR600-Lesegerät für lokale Tests")
    ap.add_argument("--port", type=int, default=2010)
    ap.add_argument("--bind", default="127.0.0.1")
    ap.add_argument("--live", type=float, default=None, help="alle SEK Sekunden eine Live-Lesung senden")
    a = ap.parse_args()

    async def run() -> None:
        server = await serve(a.bind, a.port, a.live)
        print(f"falsches APR600 auf {a.bind}:{a.port} — {len(GROUPS)} Gruppen", flush=True)
        async with server:
            await server.serve_forever()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
