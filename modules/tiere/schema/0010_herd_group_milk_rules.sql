-- Wägeregeln der Milchschafe je Tiergruppe (lib/milkRules.ts): wägen ab Tag (ohne/mit saugendem Lamm), Ampel grün bis
-- Tag, Standardabschluss, Lämmer vorher entfernen. Gelten für die Liste des Milchwägers und die Ampel der Milchwägung,
-- auf allen Geräten. JSON als Text; null = Vorgaben.
alter table herd_groups add column if not exists milk_rules text;
