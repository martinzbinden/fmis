"""Gemeinsamer Push-Handler aller Module (POST /<modul>/sync/push).

Jede Zeile wird in einem eigenen Savepoint geschrieben und einzeln
quittiert. Früher lief der ganze Push in EINER Transaktion: eine einzige
fehlerhafte Zeile (z.B. verletzter CHECK) oder ein fehlendes Schreibrecht für
EINE Tabelle lehnte alles ab — das Gerät schickte danach immer dasselbe Paket
und scheiterte immer wieder, alle neueren Eingaben blieben im Handy hängen.

Jetzt: akzeptierte Zeilen werden committet, abgelehnte kommen mit Grund in
`rejected` zurück. Der Client behält diese in der Outbox und zeigt sie an.
"""

from typing import Any, Awaitable, Callable, Iterable, Mapping

import psycopg
from fastapi import HTTPException
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel

from .auth import CurrentUser


# Recht «nachträglich ändern/stornieren»: wer es nicht hat (Mitarbeit), darf
# einen Eintrag der FRIST_TABLES nur während KORREKTUR_FRIST_MIN Minuten nach
# seinem ersten Eintreffen auf dem Server ändern oder stornieren (Storno =
# deleted_at setzen, also ebenfalls eine Änderung).
KORREKTUR_PERMISSION = "core:korrektur:write"
# Recht «Daten importieren»: Importe laufen als atomarer Push (?atomic=1)
IMPORT_PERMISSION = "core:import:write"
KORREKTUR_FRIST_MIN = 10

# Prüfung einer einzelnen Zeile durch das Modul (z.B. Anträge im Dienstplan):
# gibt einen Ablehnungsgrund zurück oder None. Läuft vor dem Schreiben.
RowGuard = Callable[[Any, str, Mapping[str, Any], CurrentUser], Awaitable[str | None]]
# Nach dem Schreiben einer Zeile (gleiche Transaktion), mit dem Stand davor (None = neu):
# z.B. Benachrichtigungen oder serverseitige Folgeänderungen. Nur für `watch`-Tabellen.
AfterWrite = Callable[[Any, str, Mapping[str, Any], dict[str, Any] | None, CurrentUser], Awaitable[None]]


class PushRequest(BaseModel):
    tables: dict[str, list[dict[str, Any]]]


class RejectedRow(BaseModel):
    """Eine abgelehnte Zeile, wie sie das Gerät liest (core/frontend/src/outbox.ts, RejectedRow).
    Hier und nur hier definiert: Die Antwort jedes Moduls läuft durch dieses Modell, und ein Feld, das
    hier fehlt, erreicht das Gerät nicht. Neue Felder von `reject()` in push_rows deshalb hier nachtragen
    (test_sync_push.py vergleicht beide)."""

    table: str
    id: str
    reason: str  # forbidden | invalid | unknown_table | frist
    detail: str
    # Stand des Servers, mit dem das Gerät seine Fassung überschreibt (Korrekturfrist, fehlendes Recht)
    current: dict[str, Any] | None = None
    # Gerät soll die Eingabe verwerfen (fehlendes Recht); current null = gibt es auf dem Server nicht.
    # Nie bei einem freigegebenen Gerät (push_rows, keep_on_device).
    revert: bool = False


class PushResponse(BaseModel):
    accepted: dict[str, int]
    rejected: list[RejectedRow] = []


class _Veto(Exception):
    def __init__(self, reason: str, detail: str, current: dict[str, Any] | None = None) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail
        self.current = current


def _reason(exc: psycopg.Error) -> str:
    """Kurzer, lesbarer Grund — ohne Zeilenwerte (die Meldungen von
    Postgres nennen Spalten und Regeln, nicht die Daten selbst)."""
    diag = exc.diag
    text = diag.message_primary or str(exc).splitlines()[0]
    if diag.constraint_name and diag.constraint_name not in text:
        text = f"{text} [{diag.constraint_name}]"
    return text[:300]


async def push_rows(
    pool: AsyncConnectionPool,
    tables: Mapping[str, list[dict[str, Any]]],
    user: CurrentUser,
    sync_tables: Mapping[str, Iterable[str]],
    area_of: Mapping[str, str] | Any,
    geometry_columns: Mapping[str, set[str]] | None = None,
    atomic: bool = False,
    frist_tables: Iterable[str] = (),
    guard: RowGuard | None = None,
    frist_filters: Mapping[str, str] | None = None,
    after_write: AfterWrite | None = None,
    watch: Iterable[str] = (),
) -> dict[str, Any]:
    """Schreibt `tables` zeilenweise. `area_of` ordnet jede Tabelle ihrem
    Rechtebereich zu (dict oder Funktion `table -> area | None`).
    `atomic=True` (Import, ?atomic=1): wird auch nur EINE Zeile abgelehnt, wird nichts
    geschrieben und mit 422 geantwortet — ein Import soll nie halb übernommen sein.
    `frist_tables`: Erfassungs-Tabellen mit Korrekturfrist (siehe KORREKTUR_PERMISSION).
    `frist_filters`: je Tabelle eine feste SQL-Bedingung, auf welche Zeilen die Frist gilt
    (z.B. nur selbst erfasste, nicht importierte oder automatisch nachgeführte).
    `guard`: Zeilenprüfung des Moduls (siehe RowGuard).
    `atomic` (Import) braucht IMPORT_PERMISSION.
    Rückgabe: {"accepted": {tabelle: anzahl}, "rejected": [{table, id, reason, detail, current?}]}."""
    geometry_columns = geometry_columns or {}
    lookup = area_of if callable(area_of) else area_of.get
    accepted: dict[str, int] = {}
    rejected: list[dict[str, Any]] = []

    if atomic and IMPORT_PERMISSION not in user.permissions:
        raise HTTPException(status_code=403, detail=f"Fehlende Berechtigung: {IMPORT_PERMISSION}")
    frist = set(frist_tables) if KORREKTUR_PERMISSION not in user.permissions else set()
    filters = frist_filters or {}
    watched = set(watch) if after_write else set()

    # fehlendes Recht: dazu gehört auch kein Verlauf
    refused: set[tuple[str, str]] = set()
    # Freigegebenes Gerät (device_sessions.py): Dort können Eingaben einer anderen Person liegen, die vorher freigegeben
    # hat. Fehlt der jetzigen das Recht, bleiben sie auf dem Gerät, statt verworfen zu werden.
    keep_on_device = user.device is not None

    def reject(table: str, row: Mapping[str, Any], reason: str, detail: str, current: dict[str, Any] | None = None, revert: bool = False) -> None:
        if revert:
            refused.add((table, str(row.get("id"))))
            if keep_on_device:
                revert, current = False, None
        entry: dict[str, Any] = {"table": table, "id": str(row.get("id")), "reason": reason, "detail": detail}
        if current is not None or revert:
            entry["current"] = current
        if revert:
            # Gerät soll die Eingabe verwerfen (current = Stand des Servers, None = gibt es dort nicht)
            entry["revert"] = True
        rejected.append(entry)

    # Verlauf (data_history) nur von Benutzern mit irgendeinem Schreibrecht in
    # diesem Modul — und nur zu Zeilen, die in diesem Push nicht abgelehnt wurden.
    may_write_any = any(
        (area := lookup(t)) is not None and f"{area}:write" in user.permissions
        for t in sync_tables
        if t != "data_history"
    )
    # Verlauf zuletzt, damit die Ablehnungen der Datenzeilen schon feststehen
    ordered = sorted(tables.items(), key=lambda kv: kv[0] == "data_history")

    async with pool.connection() as conn:
        # Äussere Transaktion eröffnen: `conn.transaction()` legt dann je
        # Zeile nur einen Savepoint an statt je Zeile zu committen (ein
        # Import schickt tausende Zeilen).
        await conn.execute("select 1")
        for table, rows in ordered:
            if not rows:
                continue
            columns = list(sync_tables.get(table) or [])
            if not columns:
                for row in rows:
                    reject(table, row, "unknown_table", f"Unbekannte Tabelle {table}")
                continue
            geometry_cols = geometry_columns.get(table, set())
            # data_history entsteht immer als Nebeneffekt einer Schreibung
            # (frontend db/write.ts: recordHistory()) — kein eigenes
            # Schreibrecht nötig, sonst würde jede Rolle mit irgendeinem
            # Schreibrecht zusätzlich history:write brauchen. Aber: nur mit
            # einem Schreibrecht im Modul, nie zu einer abgelehnten Zeile, und
            # bestehende Einträge bleiben unverändert (revisionssicher).
            if table == "data_history":
                if not may_write_any:
                    for row in rows:
                        reject(table, row, "forbidden", "Keine Schreibrechte in diesem Modul", revert=True)
                    continue
                kept = []
                for row in rows:
                    if (str(row.get("table_name")), str(row.get("row_id"))) in refused:
                        reject(table, row, "forbidden", "Gehört zu einer abgelehnten Änderung", revert=True)
                    else:
                        kept.append(row)
                rows = kept
            else:
                area = lookup(table)
                if area is None or f"{area}:write" not in user.permissions:
                    for row in rows:
                        current = await _row_for_client(conn, table, columns, geometry_cols, row.get("id")) if row.get("id") else None
                        reject(table, row, "forbidden", f"Keine Schreibrechte für {table}", current, revert=True)
                    continue

            sql_cache: dict[frozenset[str], str] = {}
            count = 0
            for row in rows:
                if not row.get("id"):
                    reject(table, row, "invalid", "Zeile ohne id")
                    continue
                params = {c: row.get(c) for c in columns}
                # Spalten, die die Zeile mitbringt (auch mit Wert null). Ein Gerät mit älterem App-Stand
                # kennt neue Spalten nicht und schickt sie nicht mit: diese bleiben auf dem Server stehen.
                sent = frozenset(c for c in columns if c in row)
                sql = sql_cache.get(sent)
                if sql is None:
                    sql = sql_cache[sent] = upsert_sql(table, columns, geometry_cols, sent)
                try:
                    # Savepoint: scheitert die Zeile, bleiben alle anderen gültig
                    async with conn.transaction():
                        if table in frist:
                            await _check_frist(conn, table, columns, geometry_cols, row, filters.get(table))
                        if guard is not None:
                            why = await guard(conn, table, row, user)
                            if why:
                                raise _Veto("forbidden", why)
                        old = await _row(conn, table, row.get("id")) if table in watched else None
                        res = await conn.execute(sql, params)
                        # nur wenn die Zeile wirklich geschrieben wurde (nicht ein älterer Stand)
                        if table in watched and res.rowcount:
                            # nicht mitgeschickte Spalten mit dem gespeicherten Wert, wie sie jetzt in der Tabelle stehen
                            stored = {c: params[c] if c in sent or old is None else old.get(c) for c in columns}
                            await after_write(conn, table, stored, old, user)
                    count += 1
                except _Veto as veto:
                    if veto.reason == "forbidden":
                        # Prüfung des Moduls verweigert: Gerät nimmt die Eingabe zurück
                        current = await _row_for_client(conn, table, columns, geometry_cols, row.get("id"))
                        reject(table, row, veto.reason, veto.detail, current, revert=True)
                    else:
                        reject(table, row, veto.reason, veto.detail, veto.current)
                except psycopg.Error as exc:
                    reject(table, row, "invalid", _reason(exc))
            accepted[table] = count
        if atomic and rejected:
            # Austritt mit Exception → der Pool rollt die Transaktion zurück
            raise HTTPException(status_code=422, detail={"message": "Zeilen abgelehnt", "rejected": rejected[:50]})
        await conn.commit()
    return {"accepted": accepted, "rejected": rejected}


def upsert_sql(table: str, columns: list[str], geometry_cols: set[str], sent: Iterable[str]) -> str:
    """Einfügen, oder eine bestehende Zeile mit neuerem updated_at überschreiben — aber nur die Spalten
    in `sent` (die das Gerät mitgeschickt hat). Fehlt einem älteren App-Stand eine Spalte, behält der Server
    ihren Wert, statt sie zu leeren. Neue Zeilen bekommen für fehlende Spalten null wie bisher."""
    sent = set(sent)
    col_list = ", ".join(f'"{c}"' for c in columns)
    # Geometrie-Spalten sind serverseitig echtes PostGIS `geometry`;
    # der Client schickt reinen GeoJSON-Text, deshalb hier explizit
    # konvertieren (`excluded."{c}"` im ON CONFLICT referenziert den
    # bereits konvertierten Wert).
    placeholders = ", ".join(
        f"ST_SetSRID(ST_GeomFromGeoJSON(%({c})s), 4326)" if c in geometry_cols else f"%({c})s"
        for c in columns
    )
    insert = f'insert into "{table}" ({col_list}) values ({placeholders}) '
    updated = [c for c in columns if c != "id" and c in sent]
    if table == "data_history" or not updated:
        return insert + "on conflict (id) do nothing"
    set_clause = ", ".join(f'"{c}" = excluded."{c}"' for c in updated)
    return insert + f'on conflict (id) do update set {set_clause} where "{table}".updated_at < excluded.updated_at'


async def _check_frist(conn: Any, table: str, columns: list[str], geometry_cols: set[str], row: Mapping[str, Any], only_where: str | None = None) -> None:
    """Wirft _Veto, wenn die Zeile schon länger als die Korrekturfrist auf dem
    Server liegt und diese Fassung sie tatsächlich ändern würde (eine
    wiederholte Zustellung desselben Stands bleibt wirkungslos und wird nicht
    beanstandet). `current` ist der Stand des Servers, damit das Gerät seine
    Änderung zurücknehmen kann."""
    extra = f" and ({only_where})" if only_where else ""
    found = await (
        await conn.execute(
            f"""
            select first_synced_at < clock_timestamp() - make_interval(mins => %s)
                   and updated_at < %s::timestamptz
            from "{table}" where id = %s{extra}
            """,
            (KORREKTUR_FRIST_MIN, row.get("updated_at"), row.get("id")),
        )
    ).fetchone()
    if not found or not found[0]:
        return
    raise _Veto(
        "frist",
        f"Nach {KORREKTUR_FRIST_MIN} Minuten kann nur noch das Büro ändern oder stornieren",
        await _row_for_client(conn, table, columns, geometry_cols, row.get("id")),
    )


async def _row_for_client(conn: Any, table: str, columns: list[str], geometry_cols: set[str], row_id: Any) -> dict[str, Any] | None:
    """Stand des Servers in der Form, die das Gerät schreibt (Geometrie als GeoJSON)."""
    col_list = ", ".join(
        f'ST_AsGeoJSON("{c}") as "{c}"' if c in geometry_cols else f'"{c}"' for c in columns
    )
    current = await (await conn.execute(f'select {col_list} from "{table}" where id = %s', (row_id,))).fetchone()
    return {c: (v.isoformat() if hasattr(v, "isoformat") else v) for c, v in zip(columns, current)} if current else None


async def _row(conn: Any, table: str, row_id: Any) -> dict[str, Any] | None:
    cur = await conn.execute(f'select * from "{table}" where id = %s', (row_id,))
    found = await cur.fetchone()
    if found is None:
        return None
    return {d.name: v for d, v in zip(cur.description, found)}

