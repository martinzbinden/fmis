-- Übergabe nach Standort (lib/handover.ts shiftCards): Eine Schicht ist Standort + Tag + Tageszeit (morgen/abend,
-- Grenze 12:00). Die Diensttypen eines Standorts sind darin die Unterkarten; ein Diensttyp ohne Plätze an allen
-- Wochentagen (weekdays nur Nullen) ist eine reine Unterkarte («Bereich», z.B. «Lämmer») ohne Dienst im Plan.
create table duty_locations (
  id uuid primary key,
  name text not null,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Standort des Diensttyps; leer = «ohne Standort» (auch wenn der Standort entfernt wurde).
alter table duty_types add column location_id uuid;

-- Übergabe-Punkte:
--   location_id   Punkt ohne Diensttyp (type_id leer) gilt für den ganzen Standort; animal bleibt für Altbestand
--   part          'morgen' | 'abend' | leer = beide; wirkt nur in reinen Unterkarten und in «Ganzer Standort»
--   sort_order    Reihenfolge innerhalb der Karte
--   paused_from/paused_until  temporär gestrichen (paused_until leer = bis auf Weiteres)
-- «dauerhaft» = recurring ohne until_date; dauerhaft löschen = closed_at (nie echte Löschung).
alter table handover_items add column location_id uuid;
alter table handover_items add column part text;
alter table handover_items add column sort_order integer not null default 0;
alter table handover_items add column paused_from date;
alter table handover_items add column paused_until date;

-- Haken in reinen Unterkarten und «Ganzer Standort» gelten je Tag und Tageszeit (type_id dort leer bzw. die
-- Unterkarte); in Unterkarten mit Dienstzeit wie bisher je Tag und Diensttyp (part leer).
alter table handover_checks add column part text;
