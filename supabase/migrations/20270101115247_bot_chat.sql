-- Листування через бота: рекрутер пише в застосунку, людина відповідає в Telegram.
-- Писати можна лише тим, хто сам підписався, відгукнувся або вже відповідав. Номер Telegram застосунок не бачить, лише chat_id.
alter table public.bot_users add column chat_id uuid not null default gen_random_uuid() unique;
create table public.bot_msgs (
  id uuid primary key default gen_random_uuid(),
  tg_id bigint not null references public.bot_users(tg_id) on delete cascade,
  dir text not null check (dir in ('in','out')),
  body text not null default '' check (char_length(body) <= 2000),
  vacancy_id uuid references public.vacancies(id) on delete set null,
  author uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz, -- бот узявся надсилати
  sent_at timestamptz,
  error text check (error in ('blocked','fail')),
  read_at timestamptz -- для dir = 'in', спільне для команди
);
create index on public.bot_msgs (tg_id, created_at);
create index on public.bot_msgs (vacancy_id);
create index on public.bot_msgs (author);
create index on public.bot_msgs (created_at) where dir = 'out' and sent_at is null and error is null;
alter table public.bot_msgs enable row level security;
revoke all on public.bot_msgs from public, anon, authenticated;
grant all on public.bot_msgs to service_role;

create function private.bot_mate() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bot_config b where b.owner_id in (select private.space((select auth.uid()))))
$$;
create function private.bot_ping() returns void
language sql security definer set search_path = '' as $$
  select net.http_post(url := 'https://ljnnatqrrtlrejrlwtsw.supabase.co/functions/v1/tg-bot?send=1', body := '{}'::jsonb)
$$;

-- Люди, яким можна написати: що шукають і чи є від них нове
create function public.bot_people() returns table (id uuid, name text, lang text, candidate_id uuid, wants jsonb, unread int, last_text text, last_dir text, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.chat_id, coalesce(k.full_name, u.name), u.lang, k.id,
    coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'city', s.city, 'key', s.city_key, 'kind', s.kind, 'housing', s.housing, 'pair', s.pair, 'created_at', s.created_at) order by s.created_at desc) from public.bot_subs s where s.tg_id = u.tg_id), '[]'),
    (select count(*)::int from public.bot_msgs m where m.tg_id = u.tg_id and m.dir = 'in' and m.read_at is null), l.body, l.dir, l.created_at
  from public.bot_users u
  left join lateral (select c.id, c.full_name from public.applications a join public.candidates c on c.id = a.candidate_id where a.tg_id = u.tg_id order by a.created_at desc limit 1) k on true
  left join lateral (select m.body, m.dir, m.created_at from public.bot_msgs m where m.tg_id = u.tg_id order by m.created_at desc limit 1) l on true
  where private.bot_mate() and (k.id is not null or l.created_at is not null or exists (select 1 from public.bot_subs s where s.tg_id = u.tg_id))
  order by coalesce(l.created_at, u.updated_at) desc limit 500
$$;
-- Відкрив листування — усе прочитано
create function public.bot_chat(p_chat uuid) returns table (id uuid, dir text, body text, vacancy_id uuid, author uuid, created_at timestamptz, sent_at timestamptz, error text)
language plpgsql security definer set search_path = '' as $$
declare t bigint;
begin
  if not private.bot_mate() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  select u.tg_id into t from public.bot_users u where u.chat_id = p_chat;
  update public.bot_msgs m set read_at = now() where m.tg_id = t and m.dir = 'in' and m.read_at is null;
  return query select x.* from (select m.id, m.dir, m.body, m.vacancy_id, m.author, m.created_at, m.sent_at, m.error from public.bot_msgs m where m.tg_id = t order by m.created_at desc limit 200) x order by x.created_at;
end $$;
create function public.bot_write(p_chat uuid, p_body text, p_vacancy uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare t bigint; b text := btrim(coalesce(p_body, ''));
begin
  if not private.bot_mate() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  if not exists (select 1 from public.bot_config where enabled) then raise exception 'Бота вимкнено. Увімкни його в налаштуваннях.' using errcode = 'P0001'; end if;
  select u.tg_id into t from public.bot_users u where u.chat_id = p_chat and (exists (select 1 from public.bot_subs s where s.tg_id = u.tg_id) or exists (select 1 from public.applications a where a.tg_id = u.tg_id) or exists (select 1 from public.bot_msgs m where m.tg_id = u.tg_id)) for update;
  if t is null then raise exception 'Цій людині вже не можна написати: вона вимкнула сповіщення або видалила дані.' using errcode = 'P0001'; end if;
  if b = '' and p_vacancy is null then raise exception 'Напиши повідомлення.' using errcode = 'P0001'; end if;
  if char_length(b) > 2000 then raise exception 'Задовге повідомлення: до 2000 знаків.' using errcode = 'P0001'; end if;
  if p_vacancy is not null and not exists (select 1 from public.bot_vacancies() v where v.id = p_vacancy) then raise exception 'Цієї вакансії немає в боті.' using errcode = 'P0001'; end if;
  -- Щоб людина не заблокувала бота: до 10 повідомлень за добу без її відповіді
  if (select count(*) from public.bot_msgs m where m.tg_id = t and m.dir = 'out' and m.created_at > greatest(now() - interval '1 day', coalesce((select max(i.created_at) from public.bot_msgs i where i.tg_id = t and i.dir = 'in'), '-infinity'))) >= 10
    then raise exception 'Уже 10 повідомлень без відповіді. Зачекай, доки людина відпише.' using errcode = 'P0001'; end if;
  insert into public.bot_msgs (tg_id, dir, body, vacancy_id, author) values (t, 'out', b, p_vacancy, (select auth.uid()));
  perform private.bot_ping();
end $$;

-- Для бота. Кожне повідомлення віддаємо один раз; якщо бот не відзвітував, повторимо за 5 хвилин
create function public.bot_outbox() returns table (id uuid, tg_id bigint, lang text, body text, vacancy_id uuid)
language sql security definer set search_path = '' as $$
  with c as (update public.bot_msgs m set claimed_at = now() where m.id in (select x.id from public.bot_msgs x where x.dir = 'out' and x.sent_at is null and x.error is null
      and x.created_at > now() - interval '1 day' and (x.claimed_at is null or x.claimed_at < now() - interval '5 minutes') order by x.created_at limit 50 for update skip locked) returning m.*)
  select c.id, c.tg_id, u.lang, c.body, c.vacancy_id from c join public.bot_users u on u.tg_id = c.tg_id order by c.created_at
$$;
-- Людина могла бути посеред вибору міста: тоді її відповідь має піти рекрутеру, а не в пошук
create function public.bot_sent_msg(p_id uuid, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare t bigint;
begin
  update public.bot_msgs set sent_at = case when p_error is null then now() end, error = p_error where id = p_id returning tg_id into t;
  if p_error is null then update public.bot_users set step = '' where tg_id = t and step = 'city'; end if;
end $$;
-- none: листування немає; first: перша відповідь після повідомлення рекрутера
create function public.bot_hear(p_tg bigint, p_body text) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.bot_users; prev text; quiet boolean; who text; cfg uuid;
begin
  select * into u from public.bot_users where tg_id = p_tg for update;
  select dir into prev from public.bot_msgs where tg_id = p_tg and (dir = 'in' or sent_at is not null) order by created_at desc limit 1;
  if prev is null then return 'none'; end if;
  if p_body is null then return 'ask'; end if;
  if (select count(*) from public.bot_msgs where tg_id = p_tg and dir = 'in' and created_at > now() - interval '1 hour') >= 30 then return 'limit'; end if;
  quiet := exists (select 1 from public.bot_msgs where tg_id = p_tg and dir = 'in' and read_at is null and created_at > now() - interval '10 minutes');
  insert into public.bot_msgs (tg_id, dir, body) values (p_tg, 'in', left(p_body, 2000));
  if not quiet then
    select split_part(btrim(c.full_name), ' ', 1) into who from public.applications a join public.candidates c on c.id = a.candidate_id where a.tg_id = p_tg order by a.created_at desc limit 1;
    who := coalesce(who, split_part(btrim(u.name), ' ', 1), (select nullif(city, '') from public.bot_subs where tg_id = p_tg order by created_at desc limit 1), 'людина з бота');
    insert into public.push_outbox (owner_id, kind, title, body) select owner_id, 'apply', 'Відповідь у боті: ' || who, 'Відкрий застосунок, щоб прочитати' from public.bot_config where enabled;
  end if;
  return case when prev = 'out' then 'first' else 'ok' end;
end $$;

do $$
declare f text;
begin
  foreach f in array array['private.bot_mate()','private.bot_ping()','public.bot_people()','public.bot_chat(uuid)','public.bot_write(uuid,text,uuid)','public.bot_outbox()','public.bot_sent_msg(uuid,text)','public.bot_hear(bigint,text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
  end loop;
end $$;
grant execute on function public.bot_people(), public.bot_chat(uuid), public.bot_write(uuid,text,uuid) to authenticated;
grant execute on function public.bot_outbox(), public.bot_sent_msg(uuid,text), public.bot_hear(bigint,text) to service_role;
select cron.schedule('bot-send', '*/5 * * * *', $$select private.bot_ping() where exists (select 1 from public.bot_msgs where dir = 'out' and sent_at is null and error is null and created_at > now() - interval '1 day' and coalesce(claimed_at, created_at) < now() - interval '4 minutes')$$);
