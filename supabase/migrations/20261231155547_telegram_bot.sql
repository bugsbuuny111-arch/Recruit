-- Telegram-бот: читає ті самі вакансії, що й застосунок, а відгук одразу стає кандидатом.
alter table public.vacancies
  add column couples text check (couples in ('yes','no')),
  add column conditions text,
  add column in_bot boolean not null default true;
alter table public.candidates add column source text check (source in ('telegram'));

-- Один бот на застосунок. Доки рядка немає або enabled = false, бот вакансій не показує
create table public.bot_config (
  id boolean primary key default true check (id),
  owner_id uuid not null references auth.users(id) on delete cascade,
  admin_name text not null check (char_length(btrim(admin_name)) between 2 and 100),
  admin_contact text not null check (char_length(btrim(admin_contact)) between 5 and 100),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
-- Анкета людини в боті: лише для сервера, без дій стирається за 90 днів
create table public.bot_users (
  tg_id bigint primary key,
  name text check (char_length(name) <= 100),
  phone text check (char_length(phone) <= 20),
  username text check (username ~ '^[A-Za-z0-9_]{3,40}$'),
  consent_at timestamptz,
  step text not null default '',
  data jsonb not null default '{}',
  last_update bigint not null default 0,
  updated_at timestamptz not null default now()
);
-- Одна людина може відгукнутися на кілька вакансій
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tg_id bigint not null,
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  vacancy_id uuid references public.vacancies(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tg_id, vacancy_id)
);
create index on public.applications (candidate_id);
create index on public.applications (vacancy_id);
create index on public.applications (owner_id);
create index on public.bot_config (owner_id);

do $$
declare t text;
begin
  foreach t in array array['bot_config','bot_users','applications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select, insert, update on public.bot_config to authenticated;
grant select on public.applications to authenticated;
create policy team_all on public.bot_config for all to authenticated using (owner_id in (select private.space((select auth.uid())))) with check (owner_id in (select private.space((select auth.uid()))));
create policy team_select on public.applications for select to authenticated using (owner_id in (select private.space((select auth.uid()))));
create trigger set_updated_at before update on public.bot_config for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.bot_users for each row execute function public.set_updated_at();

alter table public.push_outbox drop constraint push_outbox_kind_check, add constraint push_outbox_kind_check check (kind in ('ready','comments','calls','apply','test'));
alter table public.push_subscriptions drop constraint push_subscriptions_wants_check, add constraint push_subscriptions_wants_check check (wants <@ '{ready,comments,calls,apply}'),
  alter column wants set default '{ready,comments,calls,apply}';
update public.push_subscriptions set wants = array_append(wants, 'apply');

-- Лише те, що можна показати людям. Опис вакансії внутрішній (там бувають вимоги агенцій), тож бот його не отримує.
-- Умови житла з назвою агенції теж не показуємо
create function public.bot_vacancies() returns table (id uuid, title text, city text, rate_min numeric, rate_max numeric, rate_type text, schedule text, housing boolean, housing_details text, couples text, conditions text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.title, v.city, v.rate_min, v.rate_max, v.rate_type, v.schedule, v.housing,
    case when not exists (select 1 from public.agencies a where a.owner_id in (select private.space(b.owner_id)) and char_length(btrim(a.name)) > 2 and position(lower(btrim(a.name)) in lower(v.housing_details)) > 0) then v.housing_details end,
    v.couples, v.conditions
  from public.bot_config b join public.vacancies v on v.owner_id in (select private.space(b.owner_id))
  where b.enabled and v.status = 'active' and v.in_bot order by v.created_at desc
$$;

create function public.bot_apply(p_tg bigint, p_vacancy uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.bot_users; o uuid; vt text; c public.candidates; tg text[] := '{}';
begin
  select * into u from public.bot_users where tg_id = p_tg for update; -- подвійне натискання чекає своєї черги
  if u.consent_at is null or u.name is null or u.phone is null then return 'incomplete'; end if;
  select owner_id into o from public.bot_config where enabled;
  select title || ', ' || city into vt from public.bot_vacancies() where id = p_vacancy;
  if o is null or vt is null then return 'closed'; end if;
  if exists (select 1 from public.applications where tg_id = p_tg and vacancy_id = p_vacancy) then return 'dup'; end if;
  if (select count(*) from public.applications where tg_id = p_tg and created_at > now() - interval '1 day') >= 10 then return 'limit'; end if;
  select k.* into c from public.applications a join public.candidates k on k.id = a.candidate_id where a.tg_id = p_tg order by a.created_at desc limit 1;
  if c.id is null then
    if u.data->>'who' = 'pair' then tg := tg || 'Пара'::text; end if;
    if u.data->>'housing' = 'yes' then tg := tg || 'Потрібне житло'::text; end if;
    insert into public.candidates (owner_id, full_name, phone, messenger, vacancy_id, source, tags, consent_at, notes)
    values (o, u.name, u.phone, 'https://t.me/' || u.username, p_vacancy, 'telegram', tg, u.consent_at,
      case u.data->>'start' when 'now' then 'Може почати одразу.' when '2w' then 'Може почати протягом 2 тижнів.' when 'later' then 'Може почати пізніше, ніж за 2 тижні.' end) returning * into c;
  else
    -- Повторний відгук: та сама картка. Відмову повертаємо в нові, решту статусів не чіпаємо
    update public.candidates set consent_at = coalesce(consent_at, u.consent_at), tags = array_remove(tags, 'Просить видалити дані'),
      status = case when status = 'rejected' then 'new' else status end, vacancy_id = case when status = 'rejected' or vacancy_id is null then p_vacancy else vacancy_id end where id = c.id;
  end if;
  insert into public.applications (owner_id, tg_id, candidate_id, vacancy_id) values (c.owner_id, p_tg, c.id, p_vacancy);
  insert into public.push_outbox (owner_id, kind, title, body) values (coalesce(c.assigned_to, c.owner_id), 'apply', 'Відгук із Telegram: ' || split_part(btrim(u.name), ' ', 1), vt);
  return 'ok';
end $$;

-- Людина бачить лише власні відгуки
create function public.bot_mine(p_tg bigint) returns table (title text, city text, status text)
language sql stable security definer set search_path = '' as $$
  select coalesce(v.title, 'Вакансію закрито'), coalesce(v.city, ''), case when c.vacancy_id is distinct from a.vacancy_id then 'new' else c.status end
  from public.applications a join public.candidates c on c.id = a.candidate_id left join public.vacancies v on v.id = a.vacancy_id
  where a.tg_id = p_tg order by a.created_at desc limit 20
$$;

-- «Видалити мої дані»: анкету стираємо одразу, а картку видаляє рекрутер, бо від неї можуть залежати виплати
create function public.bot_forget(p_tg bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c public.candidates; found_any boolean := false;
begin
  for c in select distinct k.* from public.candidates k where k.id in (select candidate_id from public.applications where tg_id = p_tg) loop
    found_any := true;
    continue when 'Просить видалити дані' = any (c.tags);
    update public.candidates set consent_at = null, tags = (array_remove(tags, 'Чекає вас'))[1:11] || 'Просить видалити дані'::text where id = c.id;
    insert into public.push_outbox (owner_id, kind, title, body) values (coalesce(c.assigned_to, c.owner_id), 'apply', 'Просить видалити дані: ' || split_part(btrim(c.full_name), ' ', 1), 'Відкрий «Сьогодні»');
  end loop;
  delete from public.bot_users where tg_id = p_tg;
  return found_any;
end $$;
revoke all on function public.bot_vacancies(), public.bot_apply(bigint, uuid), public.bot_mine(bigint), public.bot_forget(bigint) from public, anon, authenticated;
grant execute on function public.bot_vacancies(), public.bot_apply(bigint, uuid), public.bot_mine(bigint), public.bot_forget(bigint) to service_role;

select cron.schedule('bot-clean', '20 3 * * *', $$delete from public.bot_users where updated_at < now() - interval '90 days'$$);
