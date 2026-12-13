-- Höchstzahl Tiere je Ort (z.B. Hühnerställe: bis 25 bzw. bis 80 Tiere), frei; null = keine Grenze.
-- Die Seite Geflügel warnt, wenn der Bestand einer Herde im Stall darüber liegt (lib/flock.ts capacityWarning).
alter table locations add column if not exists capacity integer check (capacity is null or capacity > 0);
