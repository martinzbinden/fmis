-- KI-Schnittstelle (MCP), Etappe 1 (core/backend/fmis_core/ki/, docs/ki-schnittstelle.md): persönliche Schlüssel für
-- Admins und Protokoll der Zugriffe. Nur auf dem Server, kein Abgleich mit den Geräten.
-- Der Schlüssel selbst wird nur einmal angezeigt; hier liegt nur sein SHA-256 (wie login_tokens).
create table api_tokens (
  id uuid primary key,
  user_id uuid not null references users(id),
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index idx_api_tokens_user on api_tokens (user_id, created_at desc);

-- Je Werkzeug-Aufruf eine Zeile, ohne Ergebnisse. Beim Werkzeug «sql» zusätzlich der Abfragetext (gekürzt).
-- Zeilen älter als 90 Tage löscht das Backend (ki/protokoll.py).
create table ki_zugriffe (
  id bigint generated always as identity primary key,
  zeit timestamptz not null default now(),
  token_id uuid not null references api_tokens(id) on delete cascade,
  werkzeug text not null,
  zeilen integer,
  dauer_ms integer,
  ok boolean not null,
  fehler text,
  abfrage text
);
create index idx_ki_zugriffe_token on ki_zugriffe (token_id, zeit desc);
create index idx_ki_zugriffe_zeit on ki_zugriffe (zeit);
