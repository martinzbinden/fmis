// Domain-Typen des Moduls Tiere — spiegeln schema/0001_init.sql.

/** 'gefluegel' (schema/0007): Bestand nur aus flock_events, keine Einzeltiere */
export type HerdSpecies = 'schafe' | 'rinder' | 'gefluegel'
export type LocationKind = 'stall' | 'weide' | 'alp' | 'andere'
/** Laufhof beim Ort (schema/0018): ständig zugänglich, zeitweise (Gänge
 * täglich erfassen) oder keiner. */
export type LaufhofMode = 'keiner' | 'staendig' | 'zeitweise'

export interface HerdLocation {
  id: string
  name: string
  site: string | null
  kind: LocationKind
  sort_order: number
  active: boolean
  notes: string | null
  updated_at: string
  deleted_at: string | null
  laufhof: LaufhofMode
  /** Höchstzahl Tiere (schema/0008), null = keine Grenze */
  capacity?: number | null
}

/** Gruppe war an diesem Tag im Laufhof (schema/0018). */
export interface HerdLaufhof {
  id: string
  group_id: string
  entry_date: string
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export interface HerdGroup {
  id: string
  name: string
  species: HerdSpecies
  milking: boolean
  active: boolean
  sort_order: number
  notes: string | null
  updated_at: string
  deleted_at: string | null
  /** Laufhof-Schema (schema/0005): Wochentage ISO 1 = Mo … 7 = So mit Komma, z.B. '2,4,6'; null = keines */
  laufhof_days?: string | null
  /** Wochentage, die bei Bedarf für die RAUS-Vorgabe dazukommen, z.B. '3' (Mi) */
  laufhof_extra_days?: string | null
  /** Laufhofgänge bis zu diesem Tag erfasst bzw. bestätigt (YYYY-MM-DD) */
  laufhof_checked_until?: string | null
  /** Farbe im Journal-Raster (schema/0006): Schlüssel der Palette des AGFF-Journals (z.B. 'blau'); null = automatisch */
  color?: string | null
  /** Absetzgruppe (schema/0009): beim Zügeln saugender Jungtiere hierher das Absetzen vorschlagen */
  wean_on_entry?: boolean | null
  /** Wägeregeln der Milchschafe (schema/0010, lib/milkRules.ts): JSON; null = Vorgaben */
  milk_rules?: string | null
  /** Rechenwerte, die von den Grundwerten der Tierart abweichen (schema/0011, lib/calcSettings.ts): JSON; null = keine */
  calc_settings?: string | null
}

/** Grundwerte der Rechenwerte je Tierart (schema/0011, lib/calcSettings.ts); id = speciesSettingsId(species). */
export interface SpeciesSettings {
  id: string
  species: HerdSpecies
  /** JSON { "<kind>": { feld: wert } }, nur Abweichungen von den eingebauten Vorgaben; null = keine */
  calc_settings: string | null
  updated_at: string
  deleted_at: string | null
}

export type StaySlot = 'stall' | 'weide'

export interface HerdStay {
  id: string
  group_id: string
  slot: StaySlot
  location_id: string | null
  parcel_id: string | null
  day_only: boolean
  from_date: string
  to_date: string | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export interface HerdMember {
  id: string
  group_id: string
  module_key: string
  animal_id: string
  label: string | null
  category: string
  from_date: string
  to_date: string | null
  updated_at: string
  deleted_at: string | null
}

export interface HerdCount {
  id: string
  group_id: string
  category: string
  count: number
  from_date: string
  to_date: string | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
  /** aus den Geflügel-Ereignissen gerechnet (lib/flock.ts), nicht gespeichert — nie zurückschreiben */
  derived?: boolean
}

export type FlockEventKind = 'einstallung' | 'ausstallung' | 'tod' | 'untersuchung' | 'bemerkung'

/** Ereignis einer Geflügelherde (schema/0007) */
export interface FlockEvent {
  id: string
  group_id: string
  event_date: string
  kind: FlockEventKind
  count: number | null
  /** Tierart bei der Einstallung (legehennen | masthuehner | truten | andere_gefluegel) */
  category: string | null
  /** ausstallung: schlachtung|verkauf|abgang · tod: verendet|getoetet · untersuchung: salmonellen · bemerkung: krankheit|verletzung|auffaellig */
  reason: string | null
  destination_id: string | null
  /** Alter beim Einstallen in Tagen */
  age_days: number | null
  /** untersuchung: negativ | positiv */
  result: string | null
  notes: string | null
  /** Gesundheitsmeldung (JSON) zur Ausstallung «schlachtung» */
  report: string | null
  updated_at: string
  deleted_at: string | null
}

export type DestinationKind = 'schlachtbetrieb' | 'handel' | 'andere'

/** Bestimmungsort (schema/0007): Schlachtbetrieb mit TVD-Nr., Händler … */
export interface Destination {
  id: string
  name: string
  place: string | null
  tvd_number: string | null
  kind: DestinationKind
  notes: string | null
  active: boolean
  sort_order: number
  updated_at: string
  deleted_at: string | null
}

export type HistoryAction = 'insert' | 'update' | 'delete'

export interface DataHistory {
  id: string
  table_name: string
  row_id: string
  action: HistoryAction
  changed_by: string | null
  changed_at: string
  snapshot: string
  updated_at: string
}
