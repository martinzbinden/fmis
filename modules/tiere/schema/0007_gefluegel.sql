-- Geflügel-Herden (Legehennen, Masthühner, Truten, Andere) als Tiergruppen mit Tierart «gefluegel».
-- Der Bestand ergibt sich allein aus den Ereignissen (flock_events: Einstallung, Ausstallung, Tod);
-- lib/flock.ts rechnet daraus die Tierzahlen je Tag (statt herd_counts), Sterblichkeit und Alter.
-- Stall, Weide und Laufhof laufen wie bei den übrigen Gruppen über herd_stays/herd_laufhof.
alter table herd_groups drop constraint if exists herd_groups_species_check;
alter table herd_groups add constraint herd_groups_species_check check (species in ('schafe', 'rinder', 'gefluegel'));

-- Ereignisse einer Geflügelherde:
--   einstallung   count, category (legehennen|masthuehner|truten|andere_gefluegel), age_days = Alter beim Einstallen
--   ausstallung   count, reason (schlachtung|verkauf|abgang), destination_id → destinations;
--                 report = Angaben der Gesundheitsmeldung (JSON, pages/HealthReport.tsx), damit sie wieder gedruckt werden kann
--   tod           count, reason (verendet|getoetet)
--   untersuchung  reason = 'salmonellen', result (negativ|positiv), notes = Befund im Wortlaut
--   bemerkung     reason (krankheit|verletzung|auffaellig), notes
create table flock_events (
  id uuid primary key,
  group_id uuid not null,
  event_date date not null,
  kind text not null check (kind in ('einstallung', 'ausstallung', 'tod', 'untersuchung', 'bemerkung')),
  count integer check (count is null or count >= 0),
  category text,
  reason text,
  destination_id uuid,
  age_days integer,
  result text,
  notes text,
  report text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index idx_flock_events_group on flock_events (group_id, event_date);

-- Bestimmungsorte für Ausstallungen und Begleitpapiere: Schlachtbetriebe (mit TVD-Nr.), Händler, andere.
create table destinations (
  id uuid primary key,
  name text not null,
  place text,
  tvd_number text,
  kind text not null default 'schlachtbetrieb' check (kind in ('schlachtbetrieb', 'handel', 'andere')),
  notes text,
  active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
