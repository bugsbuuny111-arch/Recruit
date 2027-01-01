-- Підписки в боті: людина обирає місто й умови, бот сам пише про нову вакансію. Лише за її власним бажанням.
create table public.bot_subs (
  id uuid primary key default gen_random_uuid(),
  tg_id bigint not null references public.bot_users(tg_id) on delete cascade,
  city text not null default '' check (char_length(city) <= 80),
  city_key text not null default '' check (char_length(city_key) <= 120),
  kind text not null default '' check (kind in ('','store','lift','prod','food','other')),
  housing boolean not null default false,
  pair boolean not null default false,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(), -- коли востаннє писали
  unique (tg_id, city_key, kind, housing, pair)
);
-- Вакансія чекає 10 хвилин, щоб рекрутер устиг виправити помилку
create table public.bot_queue (vacancy_id uuid primary key references public.vacancies(id) on delete cascade, due_at timestamptz not null default now() + interval '10 minutes');
-- Про що вже писали, щоб не повторюватися
create table public.bot_sent (
  tg_id bigint not null references public.bot_users(tg_id) on delete cascade,
  vacancy_id uuid not null references public.vacancies(id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (tg_id, vacancy_id)
);
create index on public.bot_sent (vacancy_id);
do $$
declare t text;
begin
  foreach t in array array['bot_subs','bot_queue','bot_sent'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create function private.bot_enqueue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not (new.status = 'active' and new.in_bot) then delete from public.bot_queue where vacancy_id = new.id;
  elsif tg_op = 'INSERT' or not (old.status = 'active' and old.in_bot) or new.city is distinct from old.city then
    insert into public.bot_queue (vacancy_id) values (new.id) on conflict (vacancy_id) do update set due_at = excluded.due_at;
  else update public.bot_queue set due_at = now() + interval '10 minutes' where vacancy_id = new.id; -- ще редагують
  end if;
  return null;
end $$;
create trigger bot_enqueue after insert or update on public.vacancies for each row execute function private.bot_enqueue();

create function public.bot_sub_add(p_tg bigint, p_city text, p_key text, p_kind text, p_housing boolean, p_pair boolean) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  if exists (select 1 from public.bot_subs where tg_id = p_tg and city_key = p_key and kind = p_kind and housing = p_housing and pair = p_pair) then return 'ok'; end if;
  if (select count(*) from public.bot_subs where tg_id = p_tg) >= 5 then return 'limit'; end if;
  insert into public.bot_subs (tg_id, city, city_key, kind, housing, pair) values (p_tg, p_city, p_key, p_kind, p_housing, p_pair);
  return 'ok';
end $$;
create function public.bot_sub_list(p_tg bigint) returns setof public.bot_subs
language sql stable security definer set search_path = '' as $$ select * from public.bot_subs where tg_id = p_tg order by created_at $$;
-- Без p_id вимикає все
create function public.bot_sub_del(p_tg bigint, p_id uuid default null) returns void
language sql security definer set search_path = '' as $$ delete from public.bot_subs where tg_id = p_tg and (p_id is null or id = p_id) $$;

create function public.bot_due() returns table (vacancy_id uuid)
language sql stable security definer set search_path = '' as $$ select q.vacancy_id from public.bot_queue q where q.due_at <= now() $$;
create function public.bot_done(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$ delete from public.bot_queue where vacancy_id = any (p_ids) and due_at <= now() $$;
-- Хто підписаний. Тих, хто вже працює через нас, не турбуємо. remind: тиждень тиші з обох боків
create function public.bot_audience(p_after bigint) returns table (tg_id bigint, lang text, subs jsonb, remind boolean)
language sql stable security definer set search_path = '' as $$
  select u.tg_id, u.lang, jsonb_agg(jsonb_build_object('city', s.city, 'kind', s.kind, 'housing', s.housing, 'pair', s.pair) order by s.created_at),
    greatest(max(s.last_at), u.updated_at) < now() - interval '7 days'
  from public.bot_subs s join public.bot_users u on u.tg_id = s.tg_id
  where u.tg_id > p_after and exists (select 1 from public.bot_config where enabled)
    and not exists (select 1 from public.applications a join public.candidates c on c.id = a.candidate_id where a.tg_id = u.tg_id and c.status = 'hired')
  group by u.tg_id order by u.tg_id limit 300
$$;
-- Забирає вакансії для людини рівно один раз, навіть якщо функцію викликали двічі
create function public.bot_claim(p_tg bigint, p_ids uuid[]) returns table (vacancy_id uuid)
language sql security definer set search_path = '' as $$
  with n as (insert into public.bot_sent as s (tg_id, vacancy_id)
    select p_tg, i from unnest(p_ids) i where not exists (select 1 from public.applications a where a.tg_id = p_tg and a.vacancy_id = i)
    on conflict (tg_id, vacancy_id) do update set sent_at = now() where s.sent_at < now() - interval '14 days' returning s.vacancy_id),
  m as (update public.bot_subs set last_at = now() where tg_id = p_tg and exists (select 1 from n))
  select n.vacancy_id from n
$$;
create function public.bot_unclaim(p_tg bigint, p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$ delete from public.bot_sent where tg_id = p_tg and vacancy_id = any (p_ids) $$;
create function public.bot_remind(p_tg bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.bot_subs set last_at = now() where tg_id = p_tg and last_at < now() - interval '7 days';
  return found;
end $$;
-- Попит для рекрутера: скільки людей чекає на роботу в місті. Без імен
create function public.bot_demand() returns table (city text, people int)
language sql stable security definer set search_path = '' as $$
  select min(s.city), count(distinct s.tg_id)::int from public.bot_subs s
  where exists (select 1 from public.bot_config b where b.owner_id in (select private.space((select auth.uid()))))
  group by s.city_key order by 2 desc, 1 limit 50
$$;
do $$
declare f text;
begin
  foreach f in array array['private.bot_enqueue()','public.bot_sub_add(bigint,text,text,text,boolean,boolean)','public.bot_sub_list(bigint)','public.bot_sub_del(bigint,uuid)','public.bot_due()','public.bot_done(uuid[])','public.bot_audience(bigint)','public.bot_claim(bigint,uuid[])','public.bot_unclaim(bigint,uuid[])','public.bot_remind(bigint)','public.bot_demand()'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    if f like 'public.%' and f <> 'public.bot_demand()' then execute 'grant execute on function ' || f || ' to service_role'; end if;
  end loop;
end $$;
grant execute on function public.bot_demand() to authenticated;

-- Будить бота лише вдень за Варшавою. Бот сам перевіряє чергу, тож ключ не потрібен
create function private.bot_wake() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if extract(hour from now() at time zone 'Europe/Warsaw') between 9 and 19 then
    perform net.http_post(url := 'https://ljnnatqrrtlrejrlwtsw.supabase.co/functions/v1/tg-bot?run=1', body := '{}'::jsonb);
  end if;
end $$;
revoke all on function private.bot_wake() from public, anon, authenticated;
select cron.schedule('bot-alerts', '*/5 * * * *', $$select private.bot_wake() where exists (select 1 from public.bot_queue where due_at <= now())$$);
select cron.schedule('bot-remind', '12 10 * * *', $$select private.bot_wake() where exists (select 1 from public.bot_subs where last_at < now() - interval '7 days')$$);
select cron.schedule('bot-queue-clean', '40 3 * * *', $$delete from public.bot_queue where due_at < now() - interval '1 day'$$);
