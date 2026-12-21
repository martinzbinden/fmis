-- Weideleistung des AGFF-Journals im Spiegel (frontend/src/agff/pages/WeideleistungPage.tsx, tools/agff_journal.py):
-- Futtermittel, Stallrationen, Wochen der Weidesaison, Ballenarten, Angaben je Parzelle und Jahr, Milchkontrollen,
-- Tierverkäufe und die Weidewerte der übrigen Herden. Nur neue Tabellen. Felder wie im AGFF-Store (agff/types.ts),
-- Vorgaben wie agff/db/seed.ts. Felder, die in der AGFF schon JSON-Text sind (posten, hinweise_ok, schnitte, umtriebe),
-- bleiben Text. Die Saison selbst (Kuhherden, Weidesystem, Assistent) steht in journal_einstellungen.
-- Verfütterte Mengen aus dem Lager schreibt die Weideleistung in stock_entnahmen (schema/0031) mit futtermittel_id
-- auf futtermittel.id.

-- Futtermittel mit Gehalten je kg TS. gruppe: grund | saft | kraft; quelle: agroscope | richtwert | feedbase | futterwert | etikett | eigen.
create table if not exists futtermittel (
  id uuid primary key,
  name text not null,
  gruppe text not null default 'grund',
  ts_pct numeric,
  nel_mj numeric,
  rp_g numeric,
  apde_g numeric,
  quelle text not null default 'eigen',
  quelle_ref text,
  aktiv boolean not null default true,
  sort_order integer not null default 0,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Stallration ab einem Tag; herde_id leer = alle Milchkühe der Weideleistung. posten: JSON-Liste (futtermittel_id, kg).
create table if not exists stallrationen (
  id uuid primary key,
  gilt_ab date not null,
  herde_id uuid,
  posten text not null default '[]',
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Woche der Weidesaison (endet am Tag «bis»): Milch, Gehalte, Weidetage, bestätigte Fläche (Aren).
create table if not exists weide_wochen (
  id uuid primary key,
  bis date not null,
  weidetage integer not null default 0,
  kuehe numeric,
  milch_kg numeric,
  milch_tage numeric,
  kaelbermilch_kg_tag numeric not null default 0,
  hausmilch_kg_tag numeric not null default 0,
  fett_pct numeric,
  eiweiss_pct numeric,
  laktose_pct numeric,
  harnstoff_mg_dl numeric,
  zellzahl numeric,
  laktationstage numeric,
  weidestunden numeric,
  flaeche_a numeric,
  abgeschlossen boolean not null default false,
  hinweise_ok text not null default '[]',
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Eigene Ballenarten (Ballenrechner): kg Frischsubstanz je Ballen, bestimmt: gewogen | geschaetzt.
create table if not exists ballenarten (
  id uuid primary key,
  name text not null,
  gewicht_kg numeric,
  ts_pct numeric,
  bestimmt text not null default 'geschaetzt',
  sort_order integer not null default 0,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Eingetragene Angaben je Parzelle und Jahr (Übersicht je Parzelle); schnitte/umtriebe leer = aus Journal und Herden.
create table if not exists weide_parzellen (
  id uuid primary key,
  parcel_id uuid not null,
  jahr integer not null,
  weidebeginn date,
  weideende date,
  schnitte text,
  umtriebe text,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Herdenwerte an der Milchkontrolle (keine Einzeltiere).
create table if not exists milchkontrollen (
  id uuid primary key,
  datum date not null,
  kuehe numeric,
  laktationstage numeric,
  milch_kg_kuh numeric,
  kuehe_unter60 numeric,
  kuehe_60_200 numeric,
  kuehe_ueber200 numeric,
  erstlaktierende numeric,
  mehrlaktierende numeric,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Verkaufte Tiere (Fleisch) einer Herde, ohne Käufer und Namen. gewicht_art: sg (Schlachtgewicht) | lg (Lebendgewicht).
create table if not exists tierverkaeufe (
  id uuid primary key,
  datum date not null,
  herde_id uuid,
  kategorie text not null default 'jungtier',
  anzahl numeric,
  gewicht_kg numeric,
  gewicht_art text not null default 'sg',
  ausbeute_pct numeric,
  erloes_chf numeric,
  notes text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Weidewerte einer Herde (id = herd_groups.id des Moduls Tiere): eigener Bedarf (MJ NEL je Tier und Tag) und Anteil
-- Stallfutter der übrigen Herden auf der Kuhweide. Eigene Tabelle, damit das Modul Tiere unberührt bleibt.
create table if not exists herden_weide (
  id uuid primary key,
  bedarf_mj numeric,
  stallanteil_pct numeric not null default 0,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
