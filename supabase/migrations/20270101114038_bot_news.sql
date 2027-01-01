-- Нові підписки в боті: рекрутер бачить місто й умови, без імен
create function public.bot_news() returns table (id uuid, city text, kind text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.city, s.kind, s.created_at from public.bot_subs s
  where exists (select 1 from public.bot_config b where b.owner_id in (select private.space((select auth.uid())))) and s.created_at > now() - interval '30 days'
  order by s.created_at desc limit 100
$$;
revoke all on function public.bot_news() from public, anon, authenticated;
grant execute on function public.bot_news() to authenticated;

-- Сповіщення на телефон. Від однієї людини не частіше, ніж раз на 10 хвилин
create function private.sub_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.bot_subs where tg_id = new.tg_id and id <> new.id and created_at > now() - interval '10 minutes') then
    insert into public.push_outbox (owner_id, kind, title, body)
    select owner_id, 'apply', 'Бот: людина чекає на роботу', coalesce(nullif(new.city, ''), 'Будь-яке місто') from public.bot_config where enabled;
  end if;
  return null;
end $$;
revoke all on function private.sub_push() from public, anon, authenticated;
create trigger sub_push after insert on public.bot_subs for each row execute function private.sub_push();
