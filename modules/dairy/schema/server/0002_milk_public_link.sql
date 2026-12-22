-- Geheimer Link für die Milchmeldung ohne Anmeldung (backend/app/milk_public.py), nur auf dem Server, nie synchronisiert.
-- Höchstens eine Zeile je Instanz; keine Zeile oder enabled = false: ausgeschaltet. Neuer Link = neues token, das alte
-- gilt sofort nicht mehr. Im Klartext, weil Admins den Link wieder anzeigen und drucken (wie betrieb.duty_feed_tokens).
create table milk_public_link (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  token text not null,
  changed_by text,
  changed_at timestamptz not null default now()
);
