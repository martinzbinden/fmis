"""MCP-Server der KI-Schnittstelle: Werkzeuge zum Lesen (docs/ki-schnittstelle.md).

Alle Werkzeuge lesen über die Rolle fmis_ki (datenbank.verbindung), nie über die Hauptverbindung. Wer anfragt, hat
zugang.KiZugang schon geprüft (Netz, Schlüssel, Admin, Bremse) und in `schluessel_id` hinterlegt.
"""

from __future__ import annotations

import contextvars
import re
import time
from typing import Annotated, Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from psycopg import sql
from pydantic import Field

from ..module_registry import MODULE_SPECS
from . import datenbank, protokoll, regeln
from .datenbank import AbfrageFehler, lesen, mit_frist, verbindung

# Schlüssel der laufenden Anfrage (gesetzt von zugang.KiZugang)
schluessel_id: contextvars.ContextVar[str | None] = contextvars.ContextVar("ki_schluessel_id", default=None)

REGELN = """\
FMIS ist die Betriebssoftware des Riedackerhofs (Milchschafe, Milchkühe, Mast, Kulturen, Wiesenjournal, Betrieb).
Diese Schnittstelle kann nur LESEN; Schreiben ist technisch ausgeschlossen.

- Ein Postgres-Schema je Modul-Instanz (z.B. dairy = Milchkühe, dairy_schafe = Milchschafe, tiere = Tiergruppen,
  fields = Kulturen/Parzellen, livestock = Mastplaner, betrieb, wiesenjournal, bau); gemeinsame Tabellen in public.
  Tabellen immer mit Schema ansprechen: dairy_schafe.animals, nicht animals.
- Gelöschte Zeilen bleiben stehen: fast jede Tabelle hat deleted_at. Für den aktuellen Stand immer
  «where deleted_at is null» setzen.
- Zeitpunkte sind timestamptz (UTC gespeichert, für die Schweiz Europe/Zurich), Kalendertage sind date.
- Ohrmarken (ear_tag) stehen wie erfasst, mit oder ohne Punkt/Leerzeichen. Vergleichen über
  upper(regexp_replace(ear_tag, '[\\s.]', '', 'g')); Schafe CH + 8 Ziffern (gedruckt 9000.0130), Rinder CH120 + 9 Ziffern.
  Tiere nennt man mit Laufnummer (lauf_nr) und Ohrmarke. Das Werkzeug tiere_suchen findet Tiere ohne SQL.
- data_history enthält je Modul den Verlauf (snapshot = Zeile als JSON-Text).
- Vorgehen: uebersicht → tabelle(schema, tabelle) für Spalten und Beispiele → sql für eigene Abfragen.
- Antworten haben ein Zeilenlimit (Vorgabe 200, höchstens 2000); «abgeschnitten: true» heisst, es gäbe mehr Zeilen:
  dann enger filtern oder zusammenfassen (count, group by) statt das Limit hochzusetzen.
- Nicht lesbar sind Zugangsdaten (Schlüssel, Anmelde-Links, Gerätefreigaben, Mail-Zugang, Kalender- und Shop-Schlüssel).
"""

LESEN = ToolAnnotations(read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False)
NAME = re.compile(r"[a-z_][a-z0-9_]{0,62}")


def _milchtier_schemata() -> list[str]:
    return [s.key for s in MODULE_SPECS if s.source == "dairy"]


async def _aufrufen(werkzeug: str, arbeit, abfrage: str | None = None) -> dict[str, Any]:
    """Ausführen mit Frist, Protokoll und Fehlern, die an die KI zurück dürfen."""
    aktuell = schluessel_id.get()
    if aktuell is None:  # ohne geprüften Zugang nie (zugang.KiZugang setzt ihn)
        raise ToolError("Kein Zugang.")
    beginn = time.monotonic()
    ergebnis: dict[str, Any] | None = None
    fehler: str | None = None
    try:
        ergebnis = await mit_frist(arbeit())
        return ergebnis
    except AbfrageFehler as exc:
        fehler = str(exc)
        raise ToolError(fehler) from None
    except ToolError as exc:
        fehler = str(exc)
        raise
    except Exception as exc:  # noqa: BLE001 - nie Interna (Verbindungsdaten) an die KI
        fehler = f"interner Fehler ({type(exc).__name__})"
        datenbank.log.exception("KI-Schnittstelle: Werkzeug %s", werkzeug)
        raise ToolError("Interner Fehler im Werkzeug.") from None
    finally:
        zeilen = None
        if ergebnis is not None:
            zeilen = ergebnis.get("anzahl")
        await protokoll.schreiben(
            regeln.Werkzeugaufruf(
                schluessel_id=aktuell,
                werkzeug=werkzeug,
                zeilen=zeilen,
                dauer_ms=int((time.monotonic() - beginn) * 1000),
                ok=fehler is None,
                fehler=fehler,
                abfrage=abfrage,
            )
        )


def _schema_pruefen(schema: str) -> str:
    if schema not in datenbank.schemata():
        raise ToolError(f"Unbekanntes Schema «{schema}». Möglich: {', '.join(datenbank.schemata())}")
    return schema


def _like(text: str) -> str:
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


async def _uebersicht() -> dict[str, Any]:
    async with verbindung() as conn:
        module = await lesen(conn, "select key, title, enabled from public.modules order by key", limit=100)
        aktiv = {z[0]: z[2] for z in module["zeilen"]}
        liste = await lesen(
            conn,
            """
            select n.nspname, c.relname, c.relkind::text, obj_description(c.oid, 'pg_class')
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = any(%s) and c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege(c.oid, 'SELECT')
            order by 1, 2
            """,
            (datenbank.schemata(),),
            limit=regeln.LIMIT_MAX,
        )
        tabellen = [z for z in liste["zeilen"] if z[2] in ("r", "p")]
        zahlen: dict[tuple[str, str], int] = {}
        if tabellen:
            teile = [
                sql.SQL("select {}::text, {}::text, count(*) from {}.{}").format(
                    sql.Literal(s), sql.Literal(t), sql.Identifier(s), sql.Identifier(t)
                )
                for s, t, _, _ in tabellen
            ]
            gezaehlt = await lesen(conn, sql.SQL(" union all ").join(teile), limit=regeln.LIMIT_MAX)
            zahlen = {(z[0], z[1]): z[2] for z in gezaehlt["zeilen"]}
    titel = {s.key: (s.title, s.source) for s in MODULE_SPECS}
    schemata: dict[str, list[dict[str, Any]]] = {}
    for s, t, art, kommentar in liste["zeilen"]:
        eintrag: dict[str, Any] = {"tabelle": t, "art": "Tabelle" if art in ("r", "p") else "Sicht"}
        if (s, t) in zahlen:
            eintrag["zeilen"] = zahlen[(s, t)]
        if kommentar:
            eintrag["kommentar"] = kommentar
        schemata.setdefault(s, []).append(eintrag)
    return {
        "regeln": REGELN,
        "module": [
            {"schema": key, "titel": titel[key][0], "modul": titel[key][1], "aktiv": aktiv.get(key)}
            for key in titel
        ],
        "schemata": schemata,
        "anzahl": len(liste["zeilen"]),
    }


async def _tabelle(schema: str, tabelle: str) -> dict[str, Any]:
    _schema_pruefen(schema)
    if not NAME.fullmatch(tabelle):
        raise ToolError("Tabellenname: Kleinbuchstaben, Ziffern und _ (siehe uebersicht).")
    async with verbindung() as conn:
        da = await lesen(
            conn,
            "select c.oid::bigint from pg_class c join pg_namespace n on n.oid = c.relnamespace "
            "where n.nspname = %s and c.relname = %s and c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege(c.oid, 'SELECT')",
            (schema, tabelle),
            limit=1,
        )
        if not da["zeilen"]:
            raise ToolError(f"Tabelle {schema}.{tabelle} gibt es nicht oder sie ist nicht lesbar (siehe uebersicht).")
        oid = da["zeilen"][0][0]
        spalten = await lesen(
            conn,
            """
            select a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, col_description(a.attrelid, a.attnum)
            from pg_attribute a where a.attrelid = %s::oid and a.attnum > 0 and not a.attisdropped order by a.attnum
            """,
            (oid,),
            limit=regeln.LIMIT_MAX,
        )
        schluessel = await lesen(
            conn,
            "select contype::text, pg_get_constraintdef(oid) from pg_constraint "
            "where conrelid = %s::oid and contype in ('p', 'u', 'f') order by contype, conname",
            (oid,),
            limit=200,
        )
        namen = [z[0] for z in spalten["zeilen"]]
        filtern = sql.SQL(" where deleted_at is null") if "deleted_at" in namen else sql.SQL("")
        beispiele = await lesen(
            conn,
            sql.SQL("select * from {}.{}{} limit 3").format(sql.Identifier(schema), sql.Identifier(tabelle), filtern),
            limit=3,
        )
    art = {"p": "Primärschlüssel", "u": "eindeutig", "f": "Fremdschlüssel"}
    return {
        "tabelle": f"{schema}.{tabelle}",
        "spalten": [
            {"name": n, "typ": t, "pflicht": bool(p), **({"kommentar": k} if k else {})}
            for n, t, p, k in spalten["zeilen"]
        ],
        "schluessel": [{"art": art.get(a, a), "definition": d} for a, d in schluessel["zeilen"]],
        "beispiele": {"spalten": beispiele["spalten"], "zeilen": beispiele["zeilen"]},
        "anzahl": len(beispiele["zeilen"]),
    }


async def _sql(abfrage: str, limit: int | None) -> dict[str, Any]:
    text = (abfrage or "").strip()
    if not text:
        raise ToolError("Leere Abfrage.")
    if len(text) > regeln.MAX_ABFRAGE_ZEICHEN:
        raise ToolError(f"Abfrage zu lang (höchstens {regeln.MAX_ABFRAGE_ZEICHEN} Zeichen).")
    async with verbindung() as conn:
        # Text unverändert, ohne Parameter: psycopg ersetzt nichts darin (auch kein %)
        return await lesen(conn, text, None, limit=regeln.limit_klemmen(limit))  # type: ignore[arg-type]


async def _tiere_suchen(text: str, modul: str | None) -> dict[str, Any]:
    suche = (text or "").strip()
    if not suche:
        raise ToolError("Suchtext fehlt.")
    ziele = _milchtier_schemata()
    if modul:
        if modul not in ziele:
            raise ToolError(f"Tier-Modul «{modul}» gibt es nicht. Möglich: {', '.join(ziele)}")
        ziele = [modul]
    kompakt = re.sub(r"[\s.]", "", suche).upper()
    treffer: dict[str, Any] = {}
    anzahl = 0
    async with verbindung() as conn:
        for schema in ziele:
            erg = await lesen(
                conn,
                sql.SQL(
                    """
                    select lauf_nr, ear_tag, name, sex, birth_date, status, exit_date, id
                    from {}.animals
                    where deleted_at is null
                      and (upper(regexp_replace(coalesce(ear_tag, ''), '[\\s.]', '', 'g')) like %s
                           or lauf_nr = %s or name ilike %s)
                    order by (status = 'aktiv') desc, lauf_nr nulls last
                    limit 51
                    """
                ).format(sql.Identifier(schema)),
                (_like(kompakt), suche, _like(suche)),
                limit=50,
            )
            treffer[schema] = {"spalten": erg["spalten"], "zeilen": erg["zeilen"], "abgeschnitten": erg["abgeschnitten"]}
            anzahl += erg["anzahl"]
    return {"suche": suche, "treffer": treffer, "anzahl": anzahl}


def bauen() -> MCPServer:
    server = MCPServer(
        name="fmis",
        title="FMIS Riedackerhof (nur lesen)",
        instructions=REGELN,
        version="1",
        log_level=None,  # Logging bleibt bei uvicorn
    )

    @server.tool(
        name="uebersicht",
        description=(
            "Überblick über die FMIS-Datenbank: Module mit ihrem Postgres-Schema, je Schema die lesbaren Tabellen und "
            "Sichten mit Zeilenzahl, dazu die Regeln für Abfragen (deleted_at, Datumsfelder, Ohrmarken). "
            "Zuerst aufrufen."
        ),
        annotations=LESEN,
    )
    async def uebersicht() -> dict[str, Any]:
        return await _aufrufen("uebersicht", _uebersicht)

    @server.tool(
        name="tabelle",
        description=(
            "Aufbau einer Tabelle oder Sicht: Spalten mit Typ, Pflichtfeld und Kommentar, Primär-/Fremdschlüssel und "
            "3 Beispielzeilen (ohne gelöschte). Schema und Tabelle wie in uebersicht."
        ),
        annotations=LESEN,
    )
    async def tabelle(
        schema: Annotated[str, Field(description="Schema, z.B. dairy_schafe, dairy, tiere, fields, public")],
        tabelle: Annotated[str, Field(description="Tabelle oder Sicht ohne Schema, z.B. animals")],
    ) -> dict[str, Any]:
        return await _aufrufen("tabelle", lambda: _tabelle(schema, tabelle))

    @server.tool(
        name="sql",
        description=(
            "Freie Leseabfrage in PostgreSQL 16 (mit PostGIS). Genau EINE Anweisung (select/with …), nur lesend, "
            "höchstens 5 Sekunden. Tabellen mit Schema angeben (dairy_schafe.animals). Für den aktuellen Stand "
            "«deleted_at is null» setzen. Antwort: spalten, zeilen (Listen in Spaltenreihenfolge), abgeschnitten "
            "(true = es gäbe mehr Zeilen als das Limit). Fehlermeldungen der Datenbank kommen zurück und helfen beim "
            "Korrigieren."
        ),
        annotations=LESEN,
    )
    async def sql_abfrage(
        abfrage: Annotated[str, Field(description="Eine SQL-Anweisung, z.B. select count(*) from dairy_schafe.animals where deleted_at is null")],
        limit: Annotated[int | None, Field(description=f"Höchstzahl Zeilen, Vorgabe {regeln.LIMIT_VORGABE}, höchstens {regeln.LIMIT_MAX}")] = None,
    ) -> dict[str, Any]:
        return await _aufrufen("sql", lambda: _sql(abfrage, limit), abfrage=abfrage)

    @server.tool(
        name="tiere_suchen",
        description=(
            "Tiere der Milchtier-Module (Milchschafe dairy_schafe, Milchkühe dairy) nach Ohrmarke (ganz oder Teil, "
            "mit oder ohne Punkte), Laufnummer (genau) oder Name (Teil) suchen. Treffer je Modul mit Laufnummer, "
            "Ohrmarke, Name, Geschlecht (w/m), Geburtsdatum, Status, Abgang und id (für eigene Abfragen)."
        ),
        annotations=LESEN,
    )
    async def tiere_suchen(
        text: Annotated[str, Field(description="Ohrmarke, Laufnummer oder Name, z.B. 9000.0130, 0130, 57 oder Flora")],
        modul: Annotated[str | None, Field(description="nur dieses Modul: dairy_schafe oder dairy")] = None,
    ) -> dict[str, Any]:
        return await _aufrufen("tiere_suchen", lambda: _tiere_suchen(text, modul))

    return server
