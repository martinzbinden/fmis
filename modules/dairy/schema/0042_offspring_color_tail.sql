-- Geburtsmeldung an die TVD (pages/TvdBirths.tsx): das Agate-Portal fragt bei Schafen je Lamm auch Farbe, Geburtsgewicht
-- und Schwanzlänge ab. Gewicht gibt es schon (birth_weight_kg, 0006); hier kommen Farbe und Schwanzlänge dazu.
-- Farbe = Schlüssel der TVD-Farbliste der Schafe (lib/recordBirth.ts SHEEP_COLORS); leer gilt auf der TVD-Seite als «weiss».
-- Schwanzlänge in cm, am 1. oder 2. Lebenstag am stehenden Lamm vom After bis zur Schwanzspitze gemessen; freiwillig.
alter table birth_offspring add column color text check (color in (
  'andere', 'braun', 'braunweiss', 'elb', 'farbig', 'gämsfarbig', 'gescheckt', 'grau', 'schwarz', 'schwarzweiss', 'weiss'
));
alter table birth_offspring add column tail_length_cm numeric(4,1) check (tail_length_cm > 0);
