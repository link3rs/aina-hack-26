-- Marca de quan s'ha buscat una tercera font per a una notícia amb dues fonts
alter table public.events add column if not exists rescue_checked_at timestamptz;
-- El mapa pot mostrar més notícies alhora
create or replace function public.events_in_bbox(min_lng double precision, min_lat double precision, max_lng double precision, max_lat double precision, cats text[] default null, since timestamptz default null)
returns setof public.event_feed language sql stable set search_path to '' as $$
  select f.* from public.event_feed f
  where f.status = 'published' and f.lat is not null
    and f.lng between min_lng and max_lng and f.lat between min_lat and max_lat
    and (cats is null or f.category_slug = any (cats))
    and (since is null or f.last_updated_at >= since)
  order by f.last_updated_at desc
  limit 1500;
$$;
