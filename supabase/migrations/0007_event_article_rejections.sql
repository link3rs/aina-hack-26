create table if not exists public.event_article_rejections (
  event_id uuid not null references public.events on delete cascade,
  article_id uuid not null references public.articles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, article_id)
);
alter table public.event_article_rejections enable row level security;
create policy "backend" on public.event_article_rejections for all to authenticated
  using ((select public.is_backend())) with check ((select public.is_backend()));
alter table public.events add column if not exists grouping_checked_at timestamptz;
