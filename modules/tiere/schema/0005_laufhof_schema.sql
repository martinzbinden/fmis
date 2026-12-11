-- Laufhof-Schema je Gruppe (Ställe mit Laufhof «zeitweise»): an welchen Wochentagen die Gruppe
-- in den Laufhof geht, welche Wochentage bei Bedarf dazukommen (RAUS-Vorgabe im Wintermonat) und
-- bis wann die Laufhofgänge erfasst bzw. bestätigt sind (Erinnerung auf der Startseite).
-- Wochentage als ISO-Nummern mit Komma, 1 = Montag … 7 = Sonntag, z.B. '2,4,6' = Di, Do, Sa;
-- null = kein Schema. Vorschlag und Prüfung: frontend/src/lib/laufhofPlan.ts.
alter table herd_groups add column laufhof_days text;
alter table herd_groups add column laufhof_extra_days text;
alter table herd_groups add column laufhof_checked_until date;
