create or replace function public.notify_event_savers(p_event uuid, p_pref text, p_title text, p_body text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  insert into public.notifications (user_id, kind, title, body, event_id)
  select b.user_id, p_pref, p_title, p_body, p_event
  from public.bookmarks b
  join public.preferences pr on pr.user_id = b.user_id
  where b.kind = 'event' and b.event_id = p_event and coalesce((pr.notify->>p_pref)::boolean, true)
    and not exists (select 1 from public.notifications x where x.user_id = b.user_id and x.event_id = p_event and x.kind = p_pref and x.created_at > now() - interval '3 hours');
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.notify_event_savers(uuid, text, text, text) from anon, public;
grant execute on function public.notify_event_savers(uuid, text, text, text) to authenticated;
