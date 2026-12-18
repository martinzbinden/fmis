-- Rechenwerte (z.B. «Milch gegen Futter», lib/calcSettings.ts) auf allen Geräten gleich, statt je Gerät im Browser.
-- Auflösung je Tier: eingebaute Vorgaben ← Grundwert der Tierart (species_settings) ← Abweichung der Tiergruppe.
-- Beide Spalten: JSON als Text { "<kind>": { feld: wert, … } } mit nur den abweichenden Feldern; null = keine Abweichung.
alter table herd_groups add column if not exists calc_settings text;

-- Grundwert je Tierart (schafe, rinder, gefluegel): gilt für alle Gruppen dieser Tierart und für Tiere ohne Gruppe.
-- Die id ist aus der Tierart abgeleitet (lib/calcSettings.ts speciesSettingsId) und auf allen Geräten gleich, damit zwei
-- Geräte offline nicht zwei Zeilen für dieselbe Tierart anlegen.
create table if not exists species_settings (
  id uuid primary key,
  species text not null,
  calc_settings text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
