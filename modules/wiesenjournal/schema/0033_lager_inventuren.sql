-- Inventur je Lagerort (nur FMIS, nicht aus dem AGFF-Journal): gemessener Bestand an einem Tag (Heustock vermessen, Ballen
-- gezählt). Sie ersetzt alles bis und mit diesem Tag; danach zählen Zugänge und Entnahmen wie bisher (docs/inventar-export.md).
-- Gerechnet wird mit kg_ts; die übrigen Zahlen halten fest, was eingegeben wurde. Ein Lagerort mit mehreren Futterarten hat
-- am selben Tag je Art eine Zeile.
--   art:     duerrfutter_belueftet | duerrfutter_unbelueftet | silage (eine Inventur hat keine Schnitte, aus denen sie folgt)
--   eingabe: kg_ts | dt_heu (dt mit 88 % TS) | ballen (Anzahl × kg_je_ballen × TS) | m3 (m³ × raumgewicht × TS)
create table if not exists lager_inventuren (
  id uuid primary key,
  lagerort_id uuid not null,
  datum date not null,
  art text not null,
  kg_ts numeric not null,
  eingabe text not null default 'kg_ts',
  menge numeric,
  kg_je_ballen numeric,
  raumgewicht numeric,
  ts_pct numeric,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists lager_inventuren_ort on lager_inventuren (lagerort_id, datum);
