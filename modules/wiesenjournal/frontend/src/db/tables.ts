// Syncbare Tabellen und ihre Spalten — Spiegel von backend/app/tables.py
// (SYNC_TABLES). Treibt sowohl den generischen upsertRow()-Helfer als auch
// den Sync-Client an.

export const SYNC_TABLES = {
  parcels: [
    'id', 'season_year', 'name', 'area_a', 'wiesentyp', 'intensitaet',
    'base_geometry', 'sort_order', 'notes', 'updated_at', 'deleted_at',
    'source', 'category', 'farm_id', 'farm_name', 'fields_lineage_id',
    'fields_declaration_id', 'external_kultur_id', 'kultur_code', 'kultur_name_de',
        'favorit', 'immer_zeigen', 'name_import',
  ],
  paddocks: [
    'id', 'paddock_id', 'version_number', 'is_current', 'parcel_id',
    'season_year', 'valid_from', 'valid_to', 'animal_group', 'geometry',
    'notes', 'created_by', 'updated_at', 'deleted_at',
  ],
  usage_entries: [
    'id', 'parcel_id', 'entry_date', 'usage_type', 'animal_count',
    'animal_group', 'paddock_version_id', 'notes', 'updated_at', 'deleted_at',
    'animal_category', 'day_only', 'label', 'value_num', 'yield_amount',
    'yield_unit', 'import_key', 'is_planned',
    // AGFF-Journal 0.65 (schema/0030_agff_journal_065.sql)
    'messart', 'hoehe_bezug', 'klicks', 'ernte',
  ],
  // fertilizer_types VOR fertilization_entries, fertilization_shares DANACH
  // (Pull wendet Tabellen in dieser Reihenfolge an; shares haben echte FKs).
  fertilizer_types: [
    'id', 'code', 'name', 'unit', 'n_kg_per_unit', 'n_avail_pct',
    'p2o5_kg_per_unit', 'k2o_kg_per_unit', 'mg_kg_per_unit', 'dilution_default',
    'container_label', 'container_size', 'legacy_code', 'sort_order', 'active',
    'notes', 'updated_at', 'deleted_at',
  ],
  fertilization_entries: [
    'id', 'parcel_id', 'entry_date', 'duengung_code', 'amount', 'unit',
    'gabe_number', 'notes', 'updated_at', 'deleted_at',
    'fertilizer_type_id', 'dilution', 'dilution_factor', 'container_count',
    'extent_type', 'track_id', 'track_width_m', 'geometry', 'area_a',
    'n_kg', 'n_avail_kg', 'p2o5_kg', 'k2o_kg', 'import_key', 'is_planned',
        'container_size', 'incomplete',
  ],
  fertilization_shares: [
    'id', 'entry_id', 'parcel_id', 'area_a', 'n_kg', 'n_avail_kg',
    'p2o5_kg', 'k2o_kg', 'updated_at', 'deleted_at',
  ],
  n_dose_summary: [
    'id', 'parcel_id', 'season_year', 'gabe_number', 'guelle_verduennung',
    'n_planned_kg', 'n_actual_kg', 'notes', 'updated_at', 'deleted_at',
  ],
  daily_farm_log: [
    'id', 'entry_date', 'laufhof_kuehe', 'laufhof_rinder', 'wetter_code',
    'niederschlag_mm', 'mond_phase', 'notes', 'updated_at', 'deleted_at',
    'laufhof_kaelber', 'laufhof_galtkuehe', 'laufhof_schafe', 'laufhof_legehennen',
    'animal_counts', 'wetter_quelle',
    'brix',
  ],
  weed_observations: [
    'id', 'season_year', 'parcel_id', 'track_id', 'observed_at',
    'weed_type', 'severity', 'treatment', 'treated_at', 'source',
    'geometry', 'notes', 'created_by', 'updated_at', 'deleted_at',
    'accuracy_m',
  ],
  // nach usage_entries (id = usage_entries.id)
  sowing_details: [
    'id', 'variety', 'tkg_g', 'germination_pct', 'seeds_m2', 'emergence_pct',
    'row_spacing_cm', 'wide_row_every', 'notes', 'updated_at', 'deleted_at',
  ],
  // Rückimport AGFF-Journal (schema/0029_agff_journal.sql)
  auslauf_ausnahmen: [
    'id', 'kategorie', 'grund', 'freitext', 'anzahl', 'tier', 'von', 'bis', 'updated_at', 'deleted_at',
  ],
  journal_einstellungen: [
    'id', 'schluessel', 'wert', 'updated_at', 'deleted_at',
  ],
  // Lager-Seite des AGFF-Journals (schema/0031_agff_lager.sql); stock_entnahmen nach lagerorte
  lagerorte: [
    'id', 'name', 'art', 'geometry', 'accuracy_m', 'photo', 'leer_seit', 'aktiv',
    'sort_order', 'notes', 'plan', 'updated_at', 'deleted_at',
  ],
  stock_entnahmen: [
    'id', 'bis', 'tage', 'futtermittel_id', 'kg', 'bezug', 'ts_pct', 'kuehe',
    'lagerort_id', 'art', 'quelle_element', 'chargen', 'ziel_lagerort_id', 'ballen',
    'notes', 'updated_at', 'deleted_at',
  ],
  // Inventur je Lagerort, nur FMIS (schema/0033_lager_inventuren.sql); nach lagerorte
  lager_inventuren: [
    'id', 'lagerort_id', 'datum', 'art', 'kg_ts', 'eingabe', 'menge', 'kg_je_ballen', 'raumgewicht',
    'ts_pct', 'notes', 'updated_at', 'deleted_at',
  ],
  // Weideleistung des AGFF-Journals (schema/0032_agff_weideleistung.sql); futtermittel vor stallrationen
  futtermittel: [
    'id', 'name', 'gruppe', 'ts_pct', 'nel_mj', 'rp_g', 'apde_g', 'quelle', 'quelle_ref', 'aktiv', 'sort_order',
    'notes', 'updated_at', 'deleted_at',
  ],
  stallrationen: [
    'id', 'gilt_ab', 'herde_id', 'posten', 'notes', 'updated_at', 'deleted_at',
  ],
  weide_wochen: [
    'id', 'bis', 'weidetage', 'kuehe', 'milch_kg', 'milch_tage', 'kaelbermilch_kg_tag', 'hausmilch_kg_tag',
    'fett_pct', 'eiweiss_pct', 'laktose_pct', 'harnstoff_mg_dl', 'zellzahl', 'laktationstage', 'weidestunden',
    'flaeche_a', 'abgeschlossen', 'hinweise_ok', 'notes', 'updated_at', 'deleted_at',
  ],
  ballenarten: [
    'id', 'name', 'gewicht_kg', 'ts_pct', 'bestimmt', 'sort_order', 'notes', 'updated_at', 'deleted_at',
  ],
  weide_parzellen: [
    'id', 'parcel_id', 'jahr', 'weidebeginn', 'weideende', 'schnitte', 'umtriebe', 'notes', 'updated_at',
    'deleted_at',
  ],
  milchkontrollen: [
    'id', 'datum', 'kuehe', 'laktationstage', 'milch_kg_kuh', 'kuehe_unter60', 'kuehe_60_200', 'kuehe_ueber200',
    'erstlaktierende', 'mehrlaktierende', 'notes', 'updated_at', 'deleted_at',
  ],
  tierverkaeufe: [
    'id', 'datum', 'herde_id', 'kategorie', 'anzahl', 'gewicht_kg', 'gewicht_art', 'ausbeute_pct', 'erloes_chf',
    'notes', 'updated_at', 'deleted_at',
  ],
  herden_weide: [
    'id', 'bedarf_mj', 'stallanteil_pct', 'updated_at', 'deleted_at',
  ],
  data_history: [
    'id', 'table_name', 'row_id', 'action', 'changed_by', 'changed_at',
    'snapshot', 'updated_at',
  ],
} as const

export type SyncTable = keyof typeof SYNC_TABLES

// Spalten vom SQL-Typ `date` (nicht `timestamptz`) — pro Tabelle, damit der
// Sync-Client Date-Objekte, die pglite zurückgibt, korrekt als YYYY-MM-DD statt
// als vollen ISO-Timestamp serialisiert.
export const DATE_ONLY_COLUMNS: Record<SyncTable, Set<string>> = {
  parcels: new Set(),
  paddocks: new Set(['valid_from', 'valid_to']),
  usage_entries: new Set(['entry_date']),
  fertilizer_types: new Set(),
  fertilization_entries: new Set(['entry_date']),
  fertilization_shares: new Set(),
  n_dose_summary: new Set(),
  daily_farm_log: new Set(['entry_date']),
  weed_observations: new Set(['treated_at']),
  sowing_details: new Set(),
  auslauf_ausnahmen: new Set(['von', 'bis']),
  journal_einstellungen: new Set(),
  lagerorte: new Set(['leer_seit']),
  stock_entnahmen: new Set(['bis']),
  lager_inventuren: new Set(['datum']),
  futtermittel: new Set(),
  stallrationen: new Set(['gilt_ab']),
  weide_wochen: new Set(['bis']),
  ballenarten: new Set(),
  weide_parzellen: new Set(['weidebeginn', 'weideende']),
  milchkontrollen: new Set(['datum']),
  tierverkaeufe: new Set(['datum']),
  herden_weide: new Set(),
  data_history: new Set(),
}
