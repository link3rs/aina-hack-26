alter table public.articles add column if not exists hydrated_at timestamptz;
alter table public.events add column if not exists location_refined_at timestamptz;
