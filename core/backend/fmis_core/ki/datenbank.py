"""Datenbank-Rolle fmis_ki: einrichten, prüfen und lesen (KI-Schnittstelle, docs/ki-schnittstelle.md).

Warum eine eigene Rolle mit eigener Verbindung und nicht `SET ROLE` auf der Hauptverbindung: Die Hauptverbindung
gehört dem Superuser der App. Ein `SET [LOCAL] ROLE` liesse sich aus einer Abfrage heraus zurücksetzen (z.B.
`set_config('role', …)` in einer Unterabfrage). fmis_ki dagegen ist nirgends Mitglied, hat NOINHERIT und kann zu
keiner anderen Rolle wechseln: Was ihr die Rechte nicht geben, sieht sie nicht.

Schichten, die alle einzeln halten sollen:
  1. Rechte: USAGE auf public und die Modul-Schemata, SELECT auf deren Tabellen/Sichten, keine Schreibrechte, kein
     CREATE, keine Sequenzen; Tabellen der Sperrliste (regeln.SPERRLISTE) gar nicht. Beim Start nach den Migrationen
     neu gesetzt und danach geprüft (_selbstpruefung). Schlägt die Prüfung fehl, wird die Rolle gesperrt (NOLOGIN)
     und /mcp antwortet 503.
  2. Jede Abfrage: neue Verbindung, Transaktion READ ONLY, genau eine Anweisung (erweitertes Protokoll: mehrere
     Befehle in einem Text lehnt der Server ab), statement_timeout, danach ROLLBACK und Verbindung zu.
  3. Rollen-Vorgaben default_transaction_read_only, statement_timeout, idle_in_transaction_session_timeout.

Das Passwort der Rolle wird beim Start aus JWT_SECRET abgeleitet (regeln.rollen_passwort) und als SCRAM-Hash gesetzt
(der Klartext steht nie in einer SQL-Anweisung, also auch nicht in einem Log des Servers). Gespeichert wird es nur im
Speicher dieses Prozesses.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import aclosing, asynccontextmanager
from typing import Any, AsyncIterator

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from ..db import DATABASE_URL, get_pool
from ..module_registry import MODULE_SPECS
from . import regeln

log = logging.getLogger("uvicorn.error")

ROLLE = regeln.ROLLE
STATEMENT_TIMEOUT_MS = 5000
VERBINDEN_TIMEOUT_S = 5
# harte Obergrenze je Werkzeug-Aufruf (Verbinden + Abfrage + Lesen), falls der Server statement_timeout nicht erzwingt
GESAMT_TIMEOUT_S = 15
MAX_VERBINDUNGEN = 8
# Einstellungen der Rolle (ALTER ROLE … SET): Namen fest, Werte fest
ROLLEN_EINSTELLUNGEN = (
    ("default_transaction_read_only", "on"),
    ("statement_timeout", f"{STATEMENT_TIMEOUT_MS}"),
    ("idle_in_transaction_session_timeout", "10000"),
    ("lock_timeout", "2000"),
    ("search_path", "public"),
)
# Systemschemata: dort setzen wir keine Rechte, sie gehören Postgres bzw. den Erweiterungen
SYSTEM_SCHEMATA = ("pg_catalog", "information_schema", "pg_toast")

_zustand: dict[str, Any] = {"bereit": False, "conninfo": None, "grund": "noch nicht eingerichtet"}


class AbfrageFehler(Exception):
    """Fehlertext, der an die KI zurück darf (Datenbank-Meldung, nie Verbindungsdaten)."""


class _PruefungFehlgeschlagen(Exception):
    pass


def schemata() -> list[str]:
    """Schemata, in denen fmis_ki lesen darf: public und jede Modul-Instanz."""
    return ["public", *[s.key for s in MODULE_SPECS]]


def bereit() -> bool:
    return bool(_zustand["bereit"])


def _sperr_teile(name: str) -> tuple[str, str]:
    schema, _, tabelle = name.partition(".")
    return schema, tabelle


async def einrichten(server_geheimnis: str) -> bool:
    """Rolle fmis_ki anlegen bzw. nachführen und ihre Rechte neu setzen (idempotent, eine Transaktion), danach prüfen.
    Nach run_migrations() aufrufen. Gibt False zurück (und /mcp bleibt aus), wenn etwas nicht geht."""
    _zustand.update(bereit=False, conninfo=None)
    passwort = regeln.rollen_passwort(server_geheimnis)
    try:
        async with get_pool("public").connection() as conn:
            row = await (await conn.execute("select rolsuper from pg_roles where rolname = current_user")).fetchone()
            if not row or not row[0]:
                _zustand["grund"] = "Datenbank-Benutzer der App ist kein Superuser"
                log.warning("KI-Schnittstelle aus: der Datenbank-Benutzer der App darf die Rolle %s nicht einrichten", ROLLE)
                return False
            scram = conn.pgconn.encrypt_password(passwort.encode(), ROLLE.encode(), b"scram-sha-256").decode()
            # die Abfrage oben hat eine Transaktion begonnen: beenden, damit die folgende die äussere ist (Commit am
            # Ende des Blocks, nicht nur ein Savepoint)
            await conn.rollback()
            try:
                async with conn.transaction():
                    await _rechte_setzen(conn, scram)
                    fehler = await _selbstpruefung(conn)
                    if fehler:
                        raise _PruefungFehlgeschlagen("; ".join(fehler))
            except _PruefungFehlgeschlagen as exc:
                # Rechte zurückgerollt; die Rolle darf sich gar nicht mehr anmelden
                await _sperren(conn)
                _zustand["grund"] = "Selbstprüfung der Rechte fehlgeschlagen"
                log.error("KI-Schnittstelle aus, Rolle %s gesperrt: %s", ROLLE, exc)
                return False
    except psycopg.Error as exc:
        _zustand["grund"] = "Einrichten fehlgeschlagen"
        log.error("KI-Schnittstelle aus: Rolle %s nicht eingerichtet (%s)", ROLLE, type(exc).__name__)
        try:
            async with get_pool("public").connection() as conn:
                await _sperren(conn)
        except Exception:  # noqa: BLE001 - nur Aufräumen
            pass
        return False

    _zustand["conninfo"] = make_conninfo(
        DATABASE_URL,
        user=ROLLE,
        password=passwort,
        connect_timeout=str(VERBINDEN_TIMEOUT_S),
        application_name="fmis-ki",
        options=f"-c default_transaction_read_only=on -c statement_timeout={STATEMENT_TIMEOUT_MS} -c search_path=public",
    )
    _zustand.update(bereit=True, grund="")
    log.info("KI-Schnittstelle: Rolle %s eingerichtet, Rechte geprüft", ROLLE)
    return True


async def _sperren(conn) -> None:
    try:
        await conn.rollback()
        exists = await (await conn.execute("select 1 from pg_roles where rolname = %s", (ROLLE,))).fetchone()
        if exists:
            await conn.execute(sql.SQL("alter role {} nologin").format(sql.Identifier(ROLLE)))
        await conn.commit()
    except psycopg.Error:
        log.error("KI-Schnittstelle: Rolle %s konnte nicht gesperrt werden", ROLLE)


async def _rechte_setzen(conn, scram: str) -> None:
    rolle = sql.Identifier(ROLLE)
    # nur ein Prozess zur Zeit (mehrere Worker starten gleichzeitig)
    await conn.execute("select pg_advisory_xact_lock(hashtext('fmis_ki einrichten'))")
    vorhanden = await (await conn.execute("select 1 from pg_roles where rolname = %s", (ROLLE,))).fetchone()
    if not vorhanden:
        await conn.execute(sql.SQL("create role {} login").format(rolle))
    await conn.execute(
        sql.SQL(
            "alter role {} with login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls "
            "connection limit {} password {}"
        ).format(rolle, sql.Literal(MAX_VERBINDUNGEN), sql.Literal(scram))
    )
    for name, wert in ROLLEN_EINSTELLUNGEN:
        await conn.execute(sql.SQL("alter role {} set {} = {}").format(rolle, sql.Identifier(name), sql.Literal(wert)))
    # Mitgliedschaften gibt es nie (sonst könnte sie mit SET ROLE wechseln): falls doch, entfernen
    for (gruppe,) in await (
        await conn.execute(
            "select r.rolname from pg_auth_members m join pg_roles r on r.oid = m.roleid "
            "join pg_roles u on u.oid = m.member where u.rolname = %s",
            (ROLLE,),
        )
    ).fetchall():
        await conn.execute(sql.SQL("revoke {} from {}").format(sql.Identifier(gruppe), rolle))

    db = sql.Identifier((await (await conn.execute("select current_database()")).fetchone())[0])
    await conn.execute(sql.SQL("revoke all on database {} from {}").format(db, rolle))
    # Temporäre Tabellen sind für PUBLIC (jede Rolle) erlaubt, sofern nicht entzogen. Die App selbst ist Superuser und
    # braucht dieses Recht nicht ausdrücklich.
    await conn.execute(sql.SQL("revoke temporary on database {} from public").format(db))
    await conn.execute(sql.SQL("grant connect on database {} to {}").format(db, rolle))
    # Ab Postgres 15 ohnehin so; ältere, hochgezogene Datenbanken könnten CREATE für PUBLIC noch haben
    await conn.execute("revoke create on schema public from public")

    vorhandene = [
        r[0] for r in await (await conn.execute("select nspname from pg_namespace where nspname = any(%s)", (schemata(),))).fetchall()
    ]
    for name in vorhandene:
        s = sql.Identifier(name)
        await conn.execute(sql.SQL("revoke all on all tables in schema {} from {}").format(s, rolle))
        await conn.execute(sql.SQL("revoke all on all sequences in schema {} from {}").format(s, rolle))
        await conn.execute(sql.SQL("revoke all on all functions in schema {} from {}").format(s, rolle))
        await conn.execute(sql.SQL("revoke all on schema {} from {}").format(s, rolle))
        await conn.execute(sql.SQL("grant usage on schema {} to {}").format(s, rolle))
        await conn.execute(sql.SQL("grant select on all tables in schema {} to {}").format(s, rolle))

    for name in regeln.SPERRLISTE:
        if (await (await conn.execute("select to_regclass(%s)", (name,))).fetchone())[0] is not None:
            schema, tabelle = _sperr_teile(name)
            await conn.execute(sql.SQL("revoke all on table {}.{} from {}").format(sql.Identifier(schema), sql.Identifier(tabelle), rolle))
    # Sichten laufen mit den Rechten ihres Besitzers (Superuser): eine Sicht über eine gesperrte Tabelle wäre ein Leck
    for schema, sicht in await (
        await conn.execute(
            "select distinct view_schema, view_name from information_schema.view_table_usage "
            "where table_schema || '.' || table_name = any(%s)",
            (list(regeln.SPERRLISTE),),
        )
    ).fetchall():
        await conn.execute(sql.SQL("revoke all on table {}.{} from {}").format(sql.Identifier(schema), sql.Identifier(sicht), rolle))
        log.warning("KI-Schnittstelle: Sicht %s.%s liest aus einer gesperrten Tabelle, für %s gesperrt", schema, sicht, ROLLE)


async def _selbstpruefung(conn) -> list[str]:
    """Was fmis_ki tatsächlich darf, aus Sicht der Datenbank. Leere Liste = in Ordnung."""
    fehler: list[str] = []
    r = await (
        await conn.execute(
            "select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit, rolcanlogin "
            "from pg_roles where rolname = %s",
            (ROLLE,),
        )
    ).fetchone()
    if r is None:
        return ["Rolle fehlt"]
    if any(r[:6]) or not r[6]:
        fehler.append("Rollen-Attribute falsch")
    if (await (await conn.execute(
        "select count(*) from pg_auth_members m join pg_roles u on u.oid = m.member where u.rolname = %s", (ROLLE,)
    )).fetchone())[0]:
        fehler.append("Rolle ist Mitglied einer anderen Rolle")
    d = await (await conn.execute(
        "select has_database_privilege(%s, current_database(), 'CREATE'), has_database_privilege(%s, current_database(), 'TEMPORARY')",
        (ROLLE, ROLLE),
    )).fetchone()
    if d[0] or d[1]:
        fehler.append("Rolle darf in der Datenbank anlegen (CREATE/TEMPORARY)")
    erstellen = [x[0] for x in await (await conn.execute(
        "select nspname from pg_namespace where has_schema_privilege(%s, oid, 'CREATE')", (ROLLE,)
    )).fetchall()]
    if erstellen:
        fehler.append(f"CREATE auf Schema {', '.join(sorted(erstellen))}")
    schreiben = await (await conn.execute(
        """
        select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'v', 'm', 'p', 'f')
          and n.nspname <> all(%s) and n.nspname not like 'pg\\_%%'
          and has_schema_privilege(%s, n.oid, 'USAGE')
          and has_table_privilege(%s, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        """,
        (list(SYSTEM_SCHEMATA), ROLLE, ROLLE),
    )).fetchall()
    eigene = set(schemata())
    for schema, tabelle in schreiben:
        if schema in eigene:
            fehler.append(f"Schreibrecht auf {schema}.{tabelle}")
        else:
            # Tabellen von Erweiterungen (z.B. PostGIS topology/tiger), Rechte für PUBLIC: nicht unsere, und jede
            # Abfrage läuft ohnehin READ ONLY
            log.warning("KI-Schnittstelle: PUBLIC darf in %s.%s schreiben (Erweiterung?)", schema, tabelle)
    folgen = await (await conn.execute(
        """
        select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'S' and n.nspname = any(%s)
          and case when c.relkind = 'S' then has_sequence_privilege(%s, c.oid, 'USAGE,SELECT,UPDATE') else false end
        """,
        (list(eigene), ROLLE),
    )).fetchall()
    if folgen:
        fehler.append("Rechte auf Sequenzen")
    for name in regeln.SPERRLISTE:
        oid = (await (await conn.execute("select to_regclass(%s)", (name,))).fetchone())[0]
        if oid is None:
            continue
        lesbar = (await (await conn.execute(
            "select has_table_privilege(%s, %s::regclass, 'SELECT') or has_any_column_privilege(%s, %s::regclass, 'SELECT')",
            (ROLLE, name, ROLLE, name),
        )).fetchone())[0]
        if lesbar:
            fehler.append(f"gesperrte Tabelle {name} lesbar")
    return fehler


# ── Lesen ─────────────────────────────────────────────────────────────────────────────────────────────────────────
def fehlertext(exc: psycopg.Error) -> str:
    """Meldung der Datenbank für die KI (hilft beim Korrigieren), ohne Verbindungsdaten."""
    diag = getattr(exc, "diag", None)
    teile = [(diag.message_primary if diag else None) or type(exc).__name__]
    if diag is not None:
        if diag.message_detail:
            teile.append(f"Detail: {diag.message_detail}")
        if diag.message_hint:
            teile.append(f"Hinweis: {diag.message_hint}")
        if diag.statement_position:
            teile.append(f"Stelle: Zeichen {diag.statement_position}")
        if diag.sqlstate:
            teile.append(f"SQLSTATE {diag.sqlstate}")
    return regeln.kuerzen(" · ".join(teile), 2000) or ""


@asynccontextmanager
async def verbindung() -> AsyncIterator[psycopg.AsyncConnection]:
    """Neue Verbindung als fmis_ki, Transaktion nur lesend; am Ende ROLLBACK und zu."""
    conninfo = _zustand["conninfo"]
    if not _zustand["bereit"] or not conninfo:
        raise AbfrageFehler("Die KI-Schnittstelle ist auf diesem Server nicht eingerichtet.")
    try:
        conn = await asyncio.wait_for(psycopg.AsyncConnection.connect(conninfo, autocommit=False), VERBINDEN_TIMEOUT_S + 1)
    except (psycopg.Error, OSError, asyncio.TimeoutError):
        # die Meldung von libpq nennt Host, Port und Benutzer: nicht an die KI
        log.warning("KI-Schnittstelle: Verbindung als %s fehlgeschlagen", ROLLE)
        raise AbfrageFehler("Datenbank im Moment nicht erreichbar.") from None
    try:
        await conn.set_read_only(True)
        yield conn
    finally:
        try:
            await conn.rollback()
        except psycopg.Error:
            pass
        await conn.close()


async def lesen(conn: psycopg.AsyncConnection, abfrage: Any, params: Any = None, limit: int = regeln.LIMIT_VORGABE) -> dict[str, Any]:
    """Eine Anweisung ausführen und höchstens `limit` Zeilen lesen (zeilenweise vom Server, Rest wird abgebrochen).
    `stream` schickt die Anweisung immer über das erweiterte Protokoll: mehrere Befehle in einem Text lehnt der Server
    dort ab («cannot insert multiple commands into a prepared statement»). Ohne params ersetzt psycopg nichts im Text."""
    begrenzer = regeln.Begrenzer(limit)
    spalten: list[str] | None = None
    try:
        async with conn.cursor() as cur:
            strom = cur.stream(abfrage, params)
            async with aclosing(strom):
                async for zeile in strom:
                    if spalten is None and cur.description:
                        spalten = [d.name for d in cur.description]
                    if not begrenzer.nehmen(zeile):
                        break
            if spalten is None:
                spalten = [d.name for d in cur.description] if cur.description else []
    except psycopg.Error as exc:
        raise AbfrageFehler(fehlertext(exc)) from None
    if begrenzer.abgeschnitten:
        # Rest der Abfrage wurde abgebrochen: diese Transaktion ist danach unbrauchbar
        await conn.rollback()
    return {"spalten": spalten, "zeilen": begrenzer.zeilen, "anzahl": len(begrenzer.zeilen), "abgeschnitten": begrenzer.abgeschnitten}


async def mit_frist(aufgabe):
    """Werkzeug mit harter Obergrenze."""
    try:
        return await asyncio.wait_for(aufgabe, GESAMT_TIMEOUT_S)
    except asyncio.TimeoutError:
        raise AbfrageFehler(f"Abgebrochen nach {GESAMT_TIMEOUT_S} s.") from None
