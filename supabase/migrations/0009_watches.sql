-- Seguiments: una cosa que l'usuari ha vist i de la qual encara no hi ha notícia. El worker la torna a buscar a les 3, 6, 9, 24 i 48 hores.
create table if not exists public.watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete cascade,
  device_id text,
  text text not null,
  query text not null,
  status text not null default 'actiu' check (status in ('actiu','resolt','caducat','cancelat')),
  checks_done int not null default 0,
  next_check_at timestamptz not null,
  last_checked_at timestamptz,
  result_title text,
  result_body text,
  result_sources jsonb,
  resolved_at timestamptz,
  seen_at timestamptz,
  push jsonb,
  created_at timestamptz not null default now(),
  check (user_id is not null or device_id is not null)
);
create index if not exists watches_due_idx on public.watches (next_check_at) where status = 'actiu';
create index if not exists watches_user_idx on public.watches (user_id, created_at desc);
create index if not exists watches_device_idx on public.watches (device_id, created_at desc);
alter table public.watches enable row level security;
create policy watches_backend on public.watches for all to authenticated using ((select public.is_backend())) with check ((select public.is_backend()));
