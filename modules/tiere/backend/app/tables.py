# Tiere: Herdengruppen, Standorte, Aufenthalte, Mitglieder, Bestände, Laufhof.

SYNC_TABLES: dict[str, list[str]] = {
    "locations": [
        "id", "name", "site", "kind", "sort_order", "active", "notes", "updated_at", "deleted_at",
        "laufhof", "capacity",
    ],
    "herd_groups": [
        "id", "name", "species", "milking", "active", "sort_order", "notes", "updated_at",
        "deleted_at", "laufhof_days", "laufhof_extra_days", "laufhof_checked_until", "color",
        "wean_on_entry", "milk_rules", "calc_settings",
    ],
    "species_settings": ["id", "species", "calc_settings", "updated_at", "deleted_at"],
    "herd_stays": [
        "id", "group_id", "slot", "location_id", "parcel_id", "day_only", "from_date", "to_date",
        "notes", "updated_at", "deleted_at",
    ],
    "herd_members": [
        "id", "group_id", "module_key", "animal_id", "label", "category", "from_date", "to_date",
        "updated_at", "deleted_at",
    ],
    "herd_counts": [
        "id", "group_id", "category", "count", "from_date", "to_date", "notes", "updated_at",
        "deleted_at",
    ],
    "herd_laufhof": [
        "id", "group_id", "entry_date", "notes", "updated_at", "deleted_at",
    ],
    "reader_pools": [
        "id", "device_group_id", "name", "device_count", "tag_count", "tags", "unmatched", "raw", "signature",
        "fetched_at", "scanned_at", "status", "handled_by", "handled_at", "imported_group_id", "updated_at",
        "deleted_at",
    ],
    "flock_events": [
        "id", "group_id", "event_date", "kind", "count", "category", "reason", "destination_id", "age_days",
        "result", "notes", "report", "updated_at", "deleted_at",
    ],
    "destinations": [
        "id", "name", "place", "tvd_number", "kind", "notes", "active", "sort_order", "updated_at", "deleted_at",
    ],
    "data_history": [
        "id", "table_name", "row_id", "action", "changed_by", "changed_at", "snapshot",
        "updated_at",
    ],
}

# Berechtigungsbereich je Tabelle (siehe wiesenjournal/backend/app/tables.py)
TABLE_AREA: dict[str, str] = {
    "locations": "tiere:herden",
    "herd_groups": "tiere:herden",
    "species_settings": "tiere:herden",
    "herd_stays": "tiere:herden",
    "herd_members": "tiere:herden",
    "herd_counts": "tiere:herden",
    "herd_laufhof": "tiere:herden",
    "reader_pools": "tiere:herden",
    "flock_events": "tiere:herden",
    "destinations": "tiere:herden",
    "data_history": "tiere:history",
}

# PostGIS-Spalten (Server), siehe schema/server/
GEOMETRY_COLUMNS: dict[str, set[str]] = {
}

# Erfassungen mit Korrekturfrist (core/backend/fmis_core/sync_push.py): wer das Recht
# «core:korrektur:write» nicht hat (Rolle Mitarbeit), ändert oder storniert sie nur
# in den ersten 10 Minuten nach dem Eintrag. Bewusst nur einmalige Einträge, nicht
# Stammdaten und nicht Zeilen, die im Alltag laufend nachgeführt werden (Tagesmeldung,
# Wägesitzung, Spuren, Behandlungsjournal).
FRIST_TABLES: set[str] = {}
