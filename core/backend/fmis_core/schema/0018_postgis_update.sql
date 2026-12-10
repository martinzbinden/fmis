-- Wechsel postgis/postgis 16-3.4 → 16-3.6 (docker-compose.yml). Gleiche Postgres-Hauptversion,
-- das Datenverzeichnis bleibt. Zwei Dinge sind danach nachzuziehen, beide hier in EINER
-- Migration (eine Transaktion): Scheitert etwas, bleibt alles auf dem alten Stand, und der
-- Rückweg auf den alten Code samt altem Image (fmis-deploy.sh) funktioniert weiter.
--
-- 1. PostGIS-Erweiterungen im Katalog auf die Version des Images heben.
-- 2. Das neue Image hat eine neuere glibc (2.31 → 2.41) und damit eine andere Sortierfolge
--    für Text. Indizes über Text wurden mit der alten Folge gebaut: alle Indizes der
--    Anwendungsschemas neu bauen, danach die Collation-Version der Datenbank nachführen
--    (sonst warnt Postgres bei jeder Verbindung). Bei rund 100 MB dauert das Sekunden.
--
-- Idempotent: Auf einer frischen Datenbank (oder einer mit pg_dump neu eingespielten wie der
-- Testumgebung) ist alles schon aktuell; das Neubauen schadet dort nicht.
-- Nach dem Extension-Update gibt es keinen Weg zurück auf das alte Image: nur über die Sicherung.
do $$
declare
  ext text;
  idx record;
begin
  foreach ext in array array['postgis', 'postgis_topology', 'postgis_tiger_geocoder'] loop
    if exists (select 1 from pg_extension where extname = ext) then
      execute format('alter extension %I update', ext);
    end if;
  end loop;

  for idx in
    select n.nspname, c.relname
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
      and n.nspname not like 'pg_temp%'
  loop
    execute format('reindex index %I.%I', idx.nspname, idx.relname);
  end loop;

  execute format('alter database %I refresh collation version', current_database());
end
$$;
