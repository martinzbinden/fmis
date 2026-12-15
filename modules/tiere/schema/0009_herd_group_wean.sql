-- Absetzgruppe (z.B. Lämmerbucht): Kommen saugende Jungtiere ohne ihre Mutter in diese Gruppe, schlägt der
-- Dialog zum Zügeln das Absetzen vor (lib/weaning.ts). null/false = kein Vorschlag.
alter table herd_groups add column if not exists wean_on_entry boolean;
