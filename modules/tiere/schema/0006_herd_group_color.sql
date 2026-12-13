-- Farbe der Gruppe im Journal-Raster (AGFF-Wiesenjournal 0.66, Herdenfarben): Schlüssel der festen Palette
-- (blau, orange, violett, tuerkis, magenta, ocker, schiefer, braun; agff/lib/herdenFarben.ts im Wiesenjournal);
-- null = automatisch (nächste freie Farbe nach der Reihenfolge der Gruppen).
alter table herd_groups add column if not exists color text;
