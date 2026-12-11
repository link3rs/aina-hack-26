alter table public.reports alter column user_id drop not null;
create policy "alta anonima backend" on public.reports for insert to authenticated
  with check (user_id is null and status = 'rebut' and (select public.is_backend()));
