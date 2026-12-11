-- Veu del Poble · esquema principal
create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;

-- ───────────────────────── Identitat
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  avatar_url text,
  is_admin boolean not null default false,
  onboarded boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.preferences (
  user_id uuid primary key references auth.users on delete cascade,
  interests text[] not null default '{}',
  theme text not null default 'auto' check (theme in ('auto','light','dark')),
  location_enabled boolean not null default false,
  notify jsonb not null default '{"saved_updates":true,"new_espurnes":true,"corrections":true,"tallafocs_done":true,"reports":true,"interests":false}',
  more_like text[] not null default '{}',
  less_like text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- Comptes de servei del backend (workers i API d'orquestració)
create table private.service_accounts (user_id uuid primary key references auth.users on delete cascade);

create or replace function public.is_backend() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.service_accounts s where s.user_id = (select auth.uid()));
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin);
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_backend() or public.is_admin();
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)))
  on conflict do nothing;
  insert into public.preferences (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not authenticated'; end if;
  delete from auth.users where id = (select auth.uid());
end $$;

-- ───────────────────────── Contingut informatiu
create table public.categories (
  slug text primary key,
  name text not null,
  position int not null default 0
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  domain text not null unique,
  feed_url text not null,
  owner_group text not null,
  language text not null default 'ca',
  scope text not null default 'nacional',
  active boolean not null default true,
  last_fetched_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create table public.articles (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources on delete cascade,
  url text not null unique,
  title text not null,
  description text,
  content text,
  image_url text,
  author text,
  language text not null default 'ca',
  tags text[] not null default '{}',
  origin_agency text,
  published_at timestamptz not null,
  fetched_at timestamptz not null default now()
);
create index articles_published_idx on public.articles (published_at desc);
create index articles_source_idx on public.articles (source_id);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  region text,
  country text not null default 'ES',
  precision text not null default 'municipi' check (precision in ('exacta','municipi','comarca','regio','pais')),
  geom extensions.geography(Point, 4326) not null,
  unique (name, country)
);
create index locations_geom_idx on public.locations using gist (geom);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  summary text,
  summary_model text,
  image_url text,
  image_credit text,
  category_slug text references public.categories on update cascade,
  location_id uuid references public.locations,
  status text not null default 'pending' check (status in ('pending','published','hidden')),
  verification_status text not null default 'pendent'
    check (verification_status in ('pendent','en_curs','sense_espurnes','amb_espurnes','no_concloent')),
  independent_sources int not null default 0,
  article_count int not null default 0,
  espurnes_count int not null default 0,
  tallafocs_version int not null default 0,
  first_seen_at timestamptz not null default now(),
  last_updated_at timestamptz not null default now(),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  fts tsvector generated always as (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(summary,''))
  ) stored
);
create index events_feed_idx on public.events (status, last_updated_at desc);
create index events_fts_idx on public.events using gin (fts);
create index events_category_idx on public.events (category_slug);
create index events_location_idx on public.events (location_id);

create table public.event_articles (
  event_id uuid not null references public.events on delete cascade,
  article_id uuid not null references public.articles on delete cascade,
  primary key (event_id, article_id),
  unique (article_id)
);

-- ───────────────────────── Tallafocs
create table public.tallafocs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events on delete cascade,
  conversation_id uuid,
  version int not null default 1,
  status text not null default 'en_curs' check (status in ('en_curs','completat','error')),
  conclusion text,
  steps jsonb not null default '[]',
  sources_consulted jsonb not null default '[]',
  model text,
  trigger text not null default 'automatic',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index tallafocs_event_idx on public.tallafocs (event_id, version desc);

create table public.claims (
  id uuid primary key default gen_random_uuid(),
  tallafocs_id uuid not null references public.tallafocs on delete cascade,
  event_id uuid references public.events on delete cascade,
  text text not null,
  verdict text not null default 'no_confirmada'
    check (verdict in ('confirmada','refutada','no_confirmada','discrepancia','descontextualitzada','opinio')),
  explanation text,
  position int not null default 0
);
create index claims_tallafocs_idx on public.claims (tallafocs_id);

create table public.espurnes (
  id uuid primary key default gen_random_uuid(),
  tallafocs_id uuid not null references public.tallafocs on delete cascade,
  event_id uuid references public.events on delete cascade,
  claim_id uuid references public.claims on delete set null,
  kind text not null check (kind in ('contradiccio','refutada','dada_incorrecta','descontextualitzada','omissio','sense_evidencia','titular')),
  nature text not null check (nature in ('fals','no_confirmat','discrepancia','opinio')),
  claim_text text not null,
  explanation text not null,
  created_at timestamptz not null default now()
);
create index espurnes_event_idx on public.espurnes (event_id);
create index espurnes_tallafocs_idx on public.espurnes (tallafocs_id);

create table public.evidence (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid references public.claims on delete cascade,
  espurna_id uuid references public.espurnes on delete cascade,
  url text not null,
  title text,
  source_name text,
  quote text,
  stance text not null default 'context' check (stance in ('suport','contradiu','context')),
  created_at timestamptz not null default now()
);
create index evidence_claim_idx on public.evidence (claim_id);
create index evidence_espurna_idx on public.evidence (espurna_id);

create table public.revisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  kind text not null check (kind in ('publicacio','noves_fonts','verificacio','correccio','resum')),
  note text not null,
  is_public boolean not null default true,
  created_at timestamptz not null default now()
);
create index revisions_event_idx on public.revisions (event_id, created_at desc);

-- ───────────────────────── Dades personals
create table public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null default 'Nova conversa',
  event_id uuid references public.events on delete set null,
  starred boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations (user_id, updated_at desc);
alter table public.tallafocs add constraint tallafocs_conversation_fk
  foreign key (conversation_id) references public.conversations on delete cascade;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null default '',
  citations jsonb not null default '[]',
  research jsonb,
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  conversation_id uuid references public.conversations on delete cascade,
  storage_path text not null,
  filename text not null,
  mime text,
  size int,
  extracted_text text,
  created_at timestamptz not null default now()
);

create table public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('event','tallafocs','conversation')),
  event_id uuid references public.events on delete cascade,
  tallafocs_id uuid references public.tallafocs on delete cascade,
  conversation_id uuid references public.conversations on delete cascade,
  collection_id uuid references public.collections on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, kind, event_id),
  unique (user_id, kind, tallafocs_id),
  unique (user_id, kind, conversation_id)
);
create index bookmarks_user_idx on public.bookmarks (user_id, created_at desc);

create table public.reactions (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  target_kind text not null check (target_kind in ('event','message','tallafocs','espurna')),
  target_id uuid not null,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (user_id, target_kind, target_id)
);

create table public.hidden_events (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  target_kind text not null check (target_kind in ('event','tallafocs','espurna','message','app')),
  target_id uuid,
  target_version int,
  type text not null check (type in ('incorrecta','font_poc_fiable','error_verificacio','desactualitzada','falta_context','traduccio','ubicacio','duplicada','inadequat','tecnic','altres')),
  explanation text,
  links text[] not null default '{}',
  status text not null default 'rebut' check (status in ('rebut','pendent','en_revisio','resolt','descartat')),
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reports_user_idx on public.reports (user_id, created_at desc);
create index reports_status_idx on public.reports (status, created_at desc);

create table public.report_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  storage_path text not null,
  filename text not null,
  mime text,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null,
  title text not null,
  body text,
  event_id uuid references public.events on delete cascade,
  report_id uuid references public.reports on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- ───────────────────────── Operació
create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running' check (status in ('running','ok','error')),
  stats jsonb not null default '{}',
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.verification_jobs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  status text not null default 'queued' check (status in ('queued','running','ok','error')),
  trigger text not null default 'automatic',
  requested_by uuid references auth.users on delete set null,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index verification_jobs_status_idx on public.verification_jobs (status, created_at);

create table public.api_metrics (
  id bigint generated always as identity primary key,
  model text not null,
  endpoint text not null,
  ok boolean not null,
  status int,
  latency_ms int,
  tokens int,
  error text,
  created_at timestamptz not null default now()
);
create index api_metrics_created_idx on public.api_metrics (created_at desc);

-- Notifica l'usuari quan canvia l'estat d'un informe
create or replace function public.notify_report_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status and new.status in ('resolt','descartat','en_revisio') then
    insert into public.notifications (user_id, kind, title, body, report_id)
    values (new.user_id, 'report',
      case new.status when 'resolt' then 'Informe resolt' when 'descartat' then 'Informe descartat' else 'Informe en revisió' end,
      new.resolution_note, new.id);
  end if;
  return new;
end $$;
create trigger reports_status_notify before update on public.reports
for each row execute function public.notify_report_status();

-- ───────────────────────── Vistes i RPC
create view public.event_feed with (security_invoker = on) as
select e.id, e.title, e.summary, e.summary_model, e.image_url, e.image_credit, e.category_slug,
       e.status, e.verification_status, e.independent_sources, e.article_count, e.espurnes_count,
       e.tallafocs_version, e.first_seen_at, e.last_updated_at, e.published_at,
       l.name as location_name, l.region as location_region, l.precision as location_precision,
       extensions.st_y(l.geom::extensions.geometry) as lat,
       extensions.st_x(l.geom::extensions.geometry) as lng
from public.events e
left join public.locations l on l.id = e.location_id;

create or replace function public.events_in_bbox(
  min_lng float8, min_lat float8, max_lng float8, max_lat float8,
  cats text[] default null, since timestamptz default null
) returns setof public.event_feed
language sql stable set search_path = '' as $$
  select f.* from public.event_feed f
  where f.status = 'published' and f.lat is not null
    and f.lng between min_lng and max_lng and f.lat between min_lat and max_lat
    and (cats is null or f.category_slug = any (cats))
    and (since is null or f.last_updated_at >= since)
  order by f.last_updated_at desc
  limit 400;
$$;

create or replace function public.events_near(lat float8, lng float8, radius_km float8 default 40)
returns setof public.event_feed
language sql stable set search_path = '' as $$
  select f.* from public.event_feed f
  join public.events e on e.id = f.id
  join public.locations l on l.id = e.location_id
  where f.status = 'published'
    and extensions.st_dwithin(l.geom, extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography, radius_km * 1000)
  order by f.last_updated_at desc
  limit 60;
$$;

create or replace function public.search_events(q text)
returns setof public.event_feed
language sql stable set search_path = '' as $$
  select f.* from public.event_feed f
  join public.events e on e.id = f.id
  where f.status = 'published' and e.fts @@ websearch_to_tsquery('simple', q)
  order by ts_rank(e.fts, websearch_to_tsquery('simple', q)) desc, f.last_updated_at desc
  limit 20;
$$;

-- ───────────────────────── RLS
do $$ declare t text; begin
  foreach t in array array['profiles','preferences','categories','sources','articles','locations','events','event_articles',
    'tallafocs','claims','espurnes','evidence','revisions','collections','conversations','messages','attachments','bookmarks',
    'reactions','hidden_events','reports','report_evidence','notifications','ingestion_jobs','verification_jobs','api_metrics']
  loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;

-- Contingut públic de lectura; escriptura només backend/admin
do $$ declare t text; begin
  foreach t in array array['categories','sources','articles','locations','event_articles','claims','espurnes','evidence']
  loop
    execute format('create policy "lectura publica" on public.%I for select using (true)', t);
    execute format('create policy "escriptura staff" on public.%I for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end $$;

create policy "lectura publica" on public.events for select
  using (status = 'published' or (select public.is_staff()));
create policy "escriptura staff" on public.events for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

create policy "lectura" on public.tallafocs for select
  using (event_id is not null or (select public.is_staff())
    or exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));
create policy "escriptura staff" on public.tallafocs for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

create policy "lectura publica" on public.revisions for select using (is_public or (select public.is_staff()));
create policy "escriptura staff" on public.revisions for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Operació: només staff
do $$ declare t text; begin
  foreach t in array array['ingestion_jobs','api_metrics']
  loop execute format('create policy "staff" on public.%I for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', t); end loop;
end $$;
create policy "staff" on public.verification_jobs for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "propis" on public.verification_jobs for select to authenticated using (requested_by = (select auth.uid()));
create policy "sol·licitar" on public.verification_jobs for insert to authenticated
  with check (requested_by = (select auth.uid()) and status = 'queued' and trigger = 'usuari');

-- Perfil
create policy "propi o staff" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
create policy "actualitza propi" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on public.profiles from authenticated, anon;
grant update (display_name, avatar_url, onboarded) on public.profiles to authenticated;

create policy "propi" on public.preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Dades privades: cada usuari només les seves
do $$ declare t text; begin
  foreach t in array array['collections','conversations','attachments','bookmarks','reactions','hidden_events','report_evidence']
  loop execute format('create policy "propi" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t); end loop;
end $$;

create policy "propi" on public.messages for all to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())))
  with check (exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));

create policy "propi lectura" on public.reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "propi alta" on public.reports for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'rebut');
create policy "revisio staff" on public.reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff lectura" on public.report_evidence for select to authenticated using ((select public.is_staff()));

create policy "propi lectura" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "propi marca" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "propi esborra" on public.notifications for delete to authenticated using (user_id = (select auth.uid()));
create policy "staff alta" on public.notifications for insert to authenticated with check ((select public.is_staff()));

-- Funcions: només qui toca
revoke execute on function public.delete_my_account() from anon, public;
grant execute on function public.delete_my_account() to authenticated;
revoke execute on function public.handle_new_user() from anon, authenticated, public;
revoke execute on function public.notify_report_status() from anon, authenticated, public;

-- ───────────────────────── Realtime
alter publication supabase_realtime add table public.events, public.tallafocs, public.espurnes, public.notifications, public.verification_jobs;

-- ───────────────────────── Storage
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 20971520), ('report-evidence', 'report-evidence', false, 20971520)
on conflict (id) do nothing;

create policy "fitxers propis" on storage.objects for all to authenticated
  using (bucket_id in ('attachments','report-evidence') and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id in ('attachments','report-evidence') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "evidencies staff" on storage.objects for select to authenticated
  using (bucket_id = 'report-evidence' and (select public.is_staff()));

-- ───────────────────────── Dades base
insert into public.categories (slug, name, position) values
  ('politica','Política',1), ('societat','Societat',2), ('economia','Economia',3), ('internacional','Internacional',4),
  ('cultura','Cultura',5), ('esports','Esports',6), ('ciencia','Ciència i tecnologia',7), ('medi-ambient','Medi ambient',8),
  ('salut','Salut',9), ('successos','Successos',10)
on conflict do nothing;
