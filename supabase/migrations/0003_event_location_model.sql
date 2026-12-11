alter table public.events add column if not exists location_model text;
comment on column public.events.location_model is 'Model que ha decidit la ubicació de la notícia (null = encara provisional).';
