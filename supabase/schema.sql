-- One row per demo event. The version column makes every write a compare-and-swap.
create table if not exists public.fairshift_events (
  id uuid primary key,
  version integer not null default 1,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
-- No policies on purpose: only the server, using the secret key, can read or write.
alter table public.fairshift_events enable row level security;
-- New Supabase projects give no role access to new tables, so allow the server role.
grant select, insert, update on public.fairshift_events to service_role;
