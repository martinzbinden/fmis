-- Gerätefreigabe per QR-Code (core/backend/fmis_core/device_sessions.py): Ein gemeinsames Gerät (z.B. Tablet am
-- Melkstand) zeigt einen Code, ein angemeldetes persönliches Gerät scannt ihn und gibt frei. Danach arbeitet das
-- Gerät befristet im Namen der freigebenden Person, mit höchstens deren Rechten (device_policy.py).
-- Code und Geheimnis liegen nur als Hash hier. Jede Anfrage des Geräts prüft diese Zeile: beenden wirkt sofort.
create table device_sessions (
  id uuid primary key,
  -- Kennung des Geräts (vom Gerät gewürfelt, steht nicht im QR-Code): erkennt es beim nächsten Mal wieder
  device_id uuid not null,
  device_name text not null,
  code_hash text not null unique,
  secret_hash text not null,
  code_expires_at timestamptz not null,
  requested_at timestamptz not null default now(),
  requested_ip text,
  in_lan boolean,
  user_agent text,
  -- Eingaben, die beim Anfragen noch ungesendet auf dem Gerät lagen (Hinweis für die freigebende Person)
  pending_rows integer not null default 0,
  user_id uuid references users(id),
  approved_at timestamptz,
  level text check (level in ('alles', 'alltag', 'lesen')),
  idle_hours integer,
  -- am Gerät verlängert: ab dann nur noch lesen
  readonly boolean not null default false,
  active_until timestamptz,
  last_active_at timestamptz,
  ended_at timestamptz,
  ended_by text
);
create index idx_device_sessions_device on device_sessions (device_id, approved_at);
create index idx_device_sessions_user on device_sessions (user_id) where ended_at is null;
