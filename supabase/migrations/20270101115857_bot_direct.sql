-- Рекрутер пише людині сам, зі свого Telegram: потрібне ім’я в Telegram або номер, яким вона поділилася
alter table public.bot_msgs add column ask boolean not null default false; -- прохання надіслати номер
drop function public.bot_people();
create function public.bot_people() returns table (id uuid, name text, lang text, username text, phone text, candidate_id uuid, wants jsonb, unread int, last_text text, last_dir text, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.chat_id, coalesce(k.full_name, u.name), u.lang, u.username, coalesce(u.phone, k.phone), k.id,
    coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'city', s.city, 'key', s.city_key, 'kind', s.kind, 'housing', s.housing, 'pair', s.pair, 'created_at', s.created_at) order by s.created_at desc) from public.bot_subs s where s.tg_id = u.tg_id), '[]'),
    (select count(*)::int from public.bot_msgs m where m.tg_id = u.tg_id and m.dir = 'in' and m.read_at is null), l.body, l.dir, l.created_at
  from public.bot_users u
  left join lateral (select c.id, c.full_name, c.phone from public.applications a join public.candidates c on c.id = a.candidate_id where a.tg_id = u.tg_id order by a.created_at desc limit 1) k on true
  left join lateral (select case when m.ask then 'Запит номера телефону' else m.body end as body, m.dir, m.created_at from public.bot_msgs m where m.tg_id = u.tg_id order by m.created_at desc limit 1) l on true
  where private.bot_mate() and (k.id is not null or l.created_at is not null or exists (select 1 from public.bot_subs s where s.tg_id = u.tg_id))
  order by coalesce(l.created_at, u.updated_at) desc limit 500
$$;
-- Просимо номер не частіше, ніж раз на добу. Перевірки доступу й ліміт робить bot_write
create function public.bot_ask_phone(p_chat uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t bigint;
begin
  select tg_id into t from public.bot_users where chat_id = p_chat and private.bot_mate();
  if exists (select 1 from public.bot_msgs where tg_id = t and ask and error is null and created_at > now() - interval '1 day') then raise exception 'Номер уже просили сьогодні. Зачекай на відповідь.' using errcode = 'P0001'; end if;
  perform public.bot_write(p_chat, 'Запит номера телефону');
  update public.bot_msgs set ask = true where id = (select id from public.bot_msgs where tg_id = t and dir = 'out' order by created_at desc limit 1);
end $$;
drop function public.bot_outbox();
create function public.bot_outbox() returns table (id uuid, tg_id bigint, lang text, body text, vacancy_id uuid, ask boolean)
language sql security definer set search_path = '' as $$
  with c as (update public.bot_msgs m set claimed_at = now() where m.id in (select x.id from public.bot_msgs x where x.dir = 'out' and x.sent_at is null and x.error is null
      and x.created_at > now() - interval '1 day' and (x.claimed_at is null or x.claimed_at < now() - interval '5 minutes') order by x.created_at limit 50 for update skip locked) returning m.*)
  select c.id, c.tg_id, u.lang, c.body, c.vacancy_id, c.ask from c join public.bot_users u on u.tg_id = c.tg_id order by c.created_at
$$;
revoke all on function public.bot_people(), public.bot_ask_phone(uuid), public.bot_outbox() from public, anon, authenticated;
grant execute on function public.bot_people(), public.bot_ask_phone(uuid) to authenticated;
grant execute on function public.bot_outbox() to service_role;
