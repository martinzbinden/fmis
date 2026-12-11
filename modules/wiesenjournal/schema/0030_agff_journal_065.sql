-- AGFF-Journal 0.65.0 im Spiegel (frontend/src/agff/, tools/agff_journal.py): Felder, die dessen Masken jetzt schreiben.
-- Nur Spalten dazu, nichts geändert oder gelöscht. JSON als Text wie journal_einstellungen.wert (agff/fmis/abbildung.ts).

-- Nutzungen: Grasaufwuchshöhe mit Messart (herbometer/zollstock/schaetzung), vor/nach dem Beweiden und Klicks des
-- Plattenherbometers (AGFF 0.27/0.39); Schnitte mit Gewicht, TS und Futterwert (AGFF 0.40, «ernte»: JSON-Objekt,
-- leer = nicht erfasst).
alter table usage_entries add column if not exists messart text;
alter table usage_entries add column if not exists hoehe_bezug text;
alter table usage_entries add column if not exists klicks numeric;
alter table usage_entries add column if not exists ernte text;

-- Tagesmeldung: Brix im Gras, je bis 3 Proben morgens und abends (AGFF 0.42, JSON {"morgen":[…],"abend":[…]}).
alter table daily_farm_log add column if not exists brix text;
