-- Lager-Seite des AGFF-Journals im Spiegel (frontend/src/agff/pages/LagerPage.tsx, tools/agff_journal.py): Lagerorte
-- (Heustock, Silo, Ballenlager …, mit Grundriss) und Bewegungen aus dem Lager (Umlagern, Pressen; Verfüttern aus der
-- Weideleistung, die im FMIS noch fehlt). Nur neue Tabellen. Felder wie im AGFF-Store (agff/types.ts Lagerort,
-- StockEntnahme, Vorgaben wie agff/db/seed.ts); JSON als Text wie journal_einstellungen.wert, die Brücke wandelt (JSON_SPALTEN in agff/fmis/abbildung.ts).

-- Lagerort. geometry: GeoJSON-Punkt als Text (kein PostGIS, nur Anzeige); photo und plan.bild: verkleinerte Daten-URL
-- (die AGFF-Seite hält die Zeile unter 3 MB); plan: Grundriss als JSON; leer_seit: Bestand zählt erst danach.
create table if not exists lagerorte (
  id uuid primary key,
  name text not null,
  art text not null default 'heustock',
  geometry text,
  accuracy_m numeric,
  photo text,
  leer_seit date,
  aktiv boolean not null default true,
  sort_order integer not null default 0,
  notes text,
  plan text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Entnahme aus dem Lager je Zeitraum (bis, tage). art leer = verfüttert, 'umgelagert' = umlagern/pressen (von lagerort_id
-- nach ziel_lagerort_id). futtermittel_id als Text: Futtermittelliste der AGFF-Weideleistung, im FMIS (noch) keine Tabelle.
-- chargen: JSON-Liste der Schnitte (usage_entries.id); ballen: JSON der gepressten Ballen.
create table if not exists stock_entnahmen (
  id uuid primary key,
  bis date not null,
  tage integer not null default 7,
  futtermittel_id text,
  kg numeric,
  bezug text not null default 'fs',
  ts_pct numeric,
  kuehe numeric,
  lagerort_id uuid,
  art text,
  quelle_element text,
  chargen text,
  ziel_lagerort_id uuid,
  ballen text,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
