-- Milchwägung: von Hand «nicht wägen» (rote Ampel, pages/Milchwaegung.tsx, lib/milkLight.ts).
-- leer = die Ampel folgt Laktationstag, saugenden Lämmern und Galt-Status.
alter table milking_slots add column no_weigh boolean;
