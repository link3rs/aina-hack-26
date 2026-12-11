alter table public.events add column if not exists is_positive boolean not null default false;
alter table public.events add column if not exists positive_checked_at timestamptz;
alter table public.events add column if not exists positive_model text;
-- La vista event_feed hi afegeix e.is_positive al final (vegeu la migració aplicada).
