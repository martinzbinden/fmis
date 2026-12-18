// Syncbare Tabellen dieses Moduls (gespiegelt in backend/app/tables.py).

export const SYNC_TABLES = {
  locations: ['id', 'name', 'site', 'kind', 'sort_order', 'active', 'notes', 'updated_at', 'deleted_at', 'laufhof', 'capacity'],
  herd_groups: [
    'id', 'name', 'species', 'milking', 'active', 'sort_order', 'notes', 'updated_at', 'deleted_at',
    'laufhof_days', 'laufhof_extra_days', 'laufhof_checked_until', 'color', 'wean_on_entry', 'milk_rules', 'calc_settings',
  ],
  species_settings: ['id', 'species', 'calc_settings', 'updated_at', 'deleted_at'],
  herd_stays: [
    'id', 'group_id', 'slot', 'location_id', 'parcel_id', 'day_only', 'from_date', 'to_date',
    'notes', 'updated_at', 'deleted_at',
  ],
  herd_members: [
    'id', 'group_id', 'module_key', 'animal_id', 'label', 'category', 'from_date', 'to_date',
    'updated_at', 'deleted_at',
  ],
  herd_counts: ['id', 'group_id', 'category', 'count', 'from_date', 'to_date', 'notes', 'updated_at', 'deleted_at'],
  herd_laufhof: ['id', 'group_id', 'entry_date', 'notes', 'updated_at', 'deleted_at'],
  reader_pools: [
    'id', 'device_group_id', 'name', 'device_count', 'tag_count', 'tags', 'unmatched', 'raw', 'signature', 'fetched_at', 'scanned_at', 'status',
    'handled_by', 'handled_at', 'imported_group_id', 'updated_at', 'deleted_at',
  ],
  flock_events: [
    'id', 'group_id', 'event_date', 'kind', 'count', 'category', 'reason', 'destination_id', 'age_days', 'result', 'notes', 'report',
    'updated_at', 'deleted_at',
  ],
  destinations: ['id', 'name', 'place', 'tvd_number', 'kind', 'notes', 'active', 'sort_order', 'updated_at', 'deleted_at'],
  data_history: [
    'id', 'table_name', 'row_id', 'action', 'changed_by', 'changed_at',
    'snapshot', 'updated_at',
  ],
} as const

export type SyncTable = keyof typeof SYNC_TABLES

// Spalten vom Typ `date` (nicht timestamptz) — der Sync-Client serialisiert sie als YYYY-MM-DD.
export const DATE_ONLY_COLUMNS: Record<SyncTable, Set<string>> = {
  locations: new Set(),
  herd_groups: new Set(['laufhof_checked_until']),
  species_settings: new Set(),
  herd_stays: new Set(['from_date', 'to_date']),
  herd_members: new Set(['from_date', 'to_date']),
  herd_counts: new Set(['from_date', 'to_date']),
  herd_laufhof: new Set(['entry_date']),
  reader_pools: new Set(),
  flock_events: new Set(['event_date']),
  destinations: new Set(),
  data_history: new Set(),
}
