-- Milch-Cockpit (pages/MilkTank.tsx, lib/milkTank.ts, backend/app/milk_public.py): tägliche Milchmeldungen in kg.
-- kind 'gemolken': total_kg (Milch gesamt) und tank_kg (davon in den Tank).
-- kind 'bezug':    withdrawn_kg aus dem Tank für Verkauf, Haushalt oder Aufzucht.
-- kind 'leerung':  die Käserei nimmt alles, der Tank ist danach leer; delivered_kg = abgegebene Menge, falls bekannt.
-- Der Tankinhalt steht nirgends, er wird aus den Meldungen seit der letzten Leerung gerechnet (Reihenfolge: occurred_at).
-- source 'public' = über den geheimen Link ohne Anmeldung (dann ist der Name Pflicht und reporter_email leer).
create table milk_tank_events (
  id uuid primary key,
  event_date date not null,
  occurred_at timestamptz not null,
  kind text not null check (kind in ('gemolken', 'bezug', 'leerung')),
  total_kg numeric(7,2) check (total_kg > 0 and total_kg <= 3000),
  tank_kg numeric(7,2) check (tank_kg >= 0 and tank_kg <= 3000),
  withdrawn_kg numeric(6,2) check (withdrawn_kg > 0 and withdrawn_kg <= 200),
  purpose text check (purpose in ('verkauf', 'haushalt', 'aufzucht')),
  delivered_kg numeric(8,2) check (delivered_kg >= 0 and delivered_kg <= 20000),
  reporter_name text check (length(reporter_name) <= 60),
  reporter_email text,
  source text not null default 'app' check (source in ('app', 'public')),
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint milk_tank_gemolken check (kind <> 'gemolken' or (total_kg is not null and tank_kg is not null and tank_kg <= total_kg)),
  constraint milk_tank_bezug check (kind <> 'bezug' or (withdrawn_kg is not null and purpose is not null)),
  constraint milk_tank_name check (source <> 'public' or reporter_name is not null)
);
create index idx_milk_tank_events_time on milk_tank_events (occurred_at desc);
