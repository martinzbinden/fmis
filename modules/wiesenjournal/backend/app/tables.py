# Syncbare Tabellen und ihre Spalten, wie in schema/SYNC_API.md dokumentiert.
# Diese Registry treibt die generischen Sync-Endpunkte (push/pull) an.

SYNC_TABLES: dict[str, list[str]] = {
    "parcels": [
        "id", "season_year", "name", "area_a", "wiesentyp", "intensitaet",
        "base_geometry", "sort_order", "notes", "updated_at", "deleted_at",
        "source", "category", "farm_id", "farm_name", "fields_lineage_id",
        "fields_declaration_id", "external_kultur_id", "kultur_code", "kultur_name_de",
        "favorit", "immer_zeigen", "name_import",
    ],
    "paddocks": [
        "id", "paddock_id", "version_number", "is_current", "parcel_id",
        "season_year", "valid_from", "valid_to", "animal_group", "geometry",
        "notes", "created_by", "updated_at", "deleted_at",
    ],
    "usage_entries": [
        "id", "parcel_id", "entry_date", "usage_type", "animal_count",
        "animal_group", "paddock_version_id", "notes", "updated_at", "deleted_at",
        "animal_category", "day_only", "label", "value_num", "yield_amount",
        "yield_unit", "import_key", "is_planned",
        # AGFF-Journal 0.65 (schema/0030_agff_journal_065.sql)
        "messart", "hoehe_bezug", "klicks", "ernte",
    ],
    # fertilizer_types VOR fertilization_entries, fertilization_shares DANACH
    # (Pull wendet Tabellen in dieser Reihenfolge an; shares haben echte FKs).
    "fertilizer_types": [
        "id", "code", "name", "unit", "n_kg_per_unit", "n_avail_pct",
        "p2o5_kg_per_unit", "k2o_kg_per_unit", "mg_kg_per_unit", "dilution_default",
        "container_label", "container_size", "legacy_code", "sort_order", "active",
        "notes", "updated_at", "deleted_at",
    ],
    "fertilization_entries": [
        "id", "parcel_id", "entry_date", "duengung_code", "amount", "unit",
        "gabe_number", "notes", "updated_at", "deleted_at",
        "fertilizer_type_id", "dilution", "dilution_factor", "container_count",
        "extent_type", "track_id", "track_width_m", "geometry", "area_a",
        "n_kg", "n_avail_kg", "p2o5_kg", "k2o_kg", "import_key", "is_planned",
        "container_size", "incomplete",
    ],
    "fertilization_shares": [
        "id", "entry_id", "parcel_id", "area_a", "n_kg", "n_avail_kg",
        "p2o5_kg", "k2o_kg", "updated_at", "deleted_at",
    ],
    "n_dose_summary": [
        "id", "parcel_id", "season_year", "gabe_number", "guelle_verduennung",
        "n_planned_kg", "n_actual_kg", "notes", "updated_at", "deleted_at",
    ],
    "daily_farm_log": [
        "id", "entry_date", "laufhof_kuehe", "laufhof_rinder", "wetter_code",
        "niederschlag_mm", "mond_phase", "notes", "updated_at", "deleted_at",
        "laufhof_kaelber", "laufhof_galtkuehe", "laufhof_schafe", "laufhof_legehennen",
        "animal_counts", "wetter_quelle",
        "brix",
    ],
    # Nur die Angaben; der Inhalt liegt in machine_file_data (nur Server).
    "weed_observations": [
        "id", "season_year", "parcel_id", "track_id", "observed_at",
        "weed_type", "severity", "treatment", "treated_at", "source",
        "geometry", "notes", "created_by", "updated_at", "deleted_at",
        "accuracy_m",
    ],
    # nach usage_entries (id = usage_entries.id)
    "sowing_details": [
        "id", "variety", "tkg_g", "germination_pct", "seeds_m2", "emergence_pct",
        "row_spacing_cm", "wide_row_every", "notes", "updated_at", "deleted_at",
    ],
    # Rückimport AGFF-Journal (schema/0029_agff_journal.sql)
    "auslauf_ausnahmen": [
        "id", "kategorie", "grund", "freitext", "anzahl", "tier", "von", "bis", "updated_at", "deleted_at",
    ],
    "journal_einstellungen": [
        "id", "schluessel", "wert", "updated_at", "deleted_at",
    ],
    # Lager-Seite des AGFF-Journals (schema/0031_agff_lager.sql); stock_entnahmen nach lagerorte
    "lagerorte": [
        "id", "name", "art", "geometry", "accuracy_m", "photo", "leer_seit", "aktiv",
        "sort_order", "notes", "plan", "updated_at", "deleted_at",
    ],
    "stock_entnahmen": [
        "id", "bis", "tage", "futtermittel_id", "kg", "bezug", "ts_pct", "kuehe",
        "lagerort_id", "art", "quelle_element", "chargen", "ziel_lagerort_id", "ballen",
        "notes", "updated_at", "deleted_at",
    ],
    # Inventur je Lagerort, nur FMIS (schema/0033_lager_inventuren.sql); nach lagerorte
    "lager_inventuren": [
        "id", "lagerort_id", "datum", "art", "kg_ts", "eingabe", "menge", "kg_je_ballen", "raumgewicht",
        "ts_pct", "notes", "updated_at", "deleted_at",
    ],
    # Weideleistung des AGFF-Journals (schema/0032_agff_weideleistung.sql); futtermittel vor stallrationen
    "futtermittel": [
        "id", "name", "gruppe", "ts_pct", "nel_mj", "rp_g", "apde_g", "quelle", "quelle_ref", "aktiv", "sort_order",
        "notes", "updated_at", "deleted_at",
    ],
    "stallrationen": [
        "id", "gilt_ab", "herde_id", "posten", "notes", "updated_at", "deleted_at",
    ],
    "weide_wochen": [
        "id", "bis", "weidetage", "kuehe", "milch_kg", "milch_tage", "kaelbermilch_kg_tag", "hausmilch_kg_tag",
        "fett_pct", "eiweiss_pct", "laktose_pct", "harnstoff_mg_dl", "zellzahl", "laktationstage", "weidestunden",
        "flaeche_a", "abgeschlossen", "hinweise_ok", "notes", "updated_at", "deleted_at",
    ],
    "ballenarten": [
        "id", "name", "gewicht_kg", "ts_pct", "bestimmt", "sort_order", "notes", "updated_at", "deleted_at",
    ],
    "weide_parzellen": [
        "id", "parcel_id", "jahr", "weidebeginn", "weideende", "schnitte", "umtriebe", "notes", "updated_at",
        "deleted_at",
    ],
    "milchkontrollen": [
        "id", "datum", "kuehe", "laktationstage", "milch_kg_kuh", "kuehe_unter60", "kuehe_60_200", "kuehe_ueber200",
        "erstlaktierende", "mehrlaktierende", "notes", "updated_at", "deleted_at",
    ],
    "tierverkaeufe": [
        "id", "datum", "herde_id", "kategorie", "anzahl", "gewicht_kg", "gewicht_art", "ausbeute_pct", "erloes_chf",
        "notes", "updated_at", "deleted_at",
    ],
    "herden_weide": [
        "id", "bedarf_mj", "stallanteil_pct", "updated_at", "deleted_at",
    ],
    "data_history": [
        "id", "table_name", "row_id", "action", "changed_by", "changed_at",
        "snapshot", "updated_at",
    ],
}

# Ordnet jede Sync-Tabelle einem Berechtigungsbereich zu (siehe
# core/backend/fmis_core/schema/0002_wiesenjournal_module.sql für die
# Rollen/Permissions). Treibt die Rechteprüfung in sync.py an: push braucht
# "<area>:write", pull liefert eine Tabelle nur mit "<area>:read".
# n_dose_summary teilt sich die Area mit fertilization_entries — beide werden
# in der Praxis immer zusammen bearbeitet (Gaben-Panel).
TABLE_AREA: dict[str, str] = {
    "parcels": "wiesenjournal:parcels",
    "paddocks": "wiesenjournal:weide",
    "usage_entries": "wiesenjournal:nutzung",
    "fertilizer_types": "wiesenjournal:duengung",
    "fertilization_entries": "wiesenjournal:duengung",
    "fertilization_shares": "wiesenjournal:duengung",
    "n_dose_summary": "wiesenjournal:duengung",
    "daily_farm_log": "wiesenjournal:tagesmeldung",
    "weed_observations": "wiesenjournal:tracking",
    "sowing_details": "wiesenjournal:nutzung",
    "auslauf_ausnahmen": "wiesenjournal:tagesmeldung",
    "journal_einstellungen": "wiesenjournal:parcels",
    # Lager gehört zur Ernte (Schnitte werden eingelagert): gleicher Bereich wie die Nutzungen
    "lagerorte": "wiesenjournal:nutzung",
    "stock_entnahmen": "wiesenjournal:nutzung",
    "lager_inventuren": "wiesenjournal:nutzung",
    # Weideleistung: gleicher Bereich wie die Koppeln (paddocks)
    "futtermittel": "wiesenjournal:weide",
    "stallrationen": "wiesenjournal:weide",
    "weide_wochen": "wiesenjournal:weide",
    "ballenarten": "wiesenjournal:weide",
    "weide_parzellen": "wiesenjournal:weide",
    "milchkontrollen": "wiesenjournal:weide",
    "tierverkaeufe": "wiesenjournal:weide",
    "herden_weide": "wiesenjournal:weide",
    "data_history": "wiesenjournal:history",
}

# Welche Spalten pro Tabelle echte PostGIS-`geometry`-Spalten sind (seit
# schema/0004_postgis_geometry.sql) statt gewöhnlicher Werte — treibt in
# sync.py die ST_AsGeoJSON/ST_GeomFromGeoJSON-Konvertierung an der Sync-
# Grenze an. Der Client (pglite) sieht davon nichts, er sendet/empfängt
# weiterhin reinen GeoJSON-Text.
GEOMETRY_COLUMNS: dict[str, set[str]] = {
    "parcels": {"base_geometry"},
    "paddocks": {"geometry"},
    "fertilization_entries": {"geometry"},
    "weed_observations": {"geometry"},
}

# Erfassungen mit Korrekturfrist (core/backend/fmis_core/sync_push.py): wer das Recht
# «core:korrektur:write» nicht hat (Rolle Mitarbeit), ändert oder storniert sie nur
# in den ersten 10 Minuten nach dem Eintrag. Bewusst nur einmalige Einträge, nicht
# Stammdaten und nicht Zeilen, die im Alltag laufend nachgeführt werden (Tagesmeldung,
# Wägesitzung, Spuren, Behandlungsjournal).
FRIST_TABLES: set[str] = {"usage_entries", "fertilization_entries", "fertilization_shares", "weed_observations", "sowing_details"}
