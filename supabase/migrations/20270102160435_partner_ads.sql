-- Платні оголошення інших рекрутерів у боті. Окремо від вакансій команди: у CRM, пости й API Muse вони не потрапляють.
-- Шлях: замовлення → BLIK → команда підтверджує оплату → код на пошту → оголошення → перевірка → показ 30 днів від першої публікації.
create table public.ad_config (
  id boolean primary key default true check (id),
  price numeric(8,2) check (price > 0 and price <= 10000),
  blik text check (blik ~ '^\+?[0-9][0-9 ]{8,18}$'),
  payee text check (char_length(payee) <= 100),
  enabled boolean not null default false,
  mail_state text check (mail_state in ('ok','nokey','auth','fail','wait')), -- чи вміє бот слати листи
  mail_at timestamptz,
  updated_at timestamptz not null default now(),
  check (not enabled or (price is not null and blik is not null))
);
create table public.ad_orders (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity unique, -- у назві переказу
  tg_id bigint, -- порожньо, коли людина стерла свої дані
  username text,
  name text not null check (char_length(name) between 2 and 80),
  email text check (char_length(email) <= 120),
  firm text check (char_length(firm) <= 80),
  price numeric(8,2) not null,
  status text not null default 'new' check (status in ('new','claimed','paid','active','ended','cancelled')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  paid_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  code_hash text, -- сам код є лише в листі
  code_until timestamptz,
  mails int not null default 0,
  mailed_at timestamptz,
  mail_error text check (mail_error in ('nokey','auth','fail','limit')),
  tries int not null default 0,
  tried_at timestamptz,
  started_at timestamptz, -- перша публікація
  until timestamptz,
  warned boolean not null default false
);
create unique index ad_orders_open on public.ad_orders (tg_id) where status in ('new','claimed','paid');
create index on public.ad_orders (tg_id);
create index on public.ad_orders (paid_by);
create table public.ads (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ad_orders(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft','review','fix','live','off')),
  title text check (char_length(title) <= 120),
  city text check (char_length(city) <= 80),
  rate_min numeric(8,2) check (rate_min > 0),
  rate_max numeric(8,2) check (rate_max >= rate_min),
  rate_type text check (rate_type in ('netto','brutto')),
  schedule text check (char_length(schedule) <= 200),
  contract text check (contract in ('zlecenie','o_prace','tymczasowa','b2b')),
  housing boolean not null default false,
  housing_details text check (char_length(housing_details) <= 120),
  couples text check (couples in ('yes','no')),
  details text check (char_length(details) <= 2000),
  look text check (look in ('text','own','ours')),
  photo text check (char_length(photo) <= 300), -- file_id у Telegram
  photo_key uuid not null default gen_random_uuid(), -- щоб застосунок міг показати картинку
  note text check (char_length(note) <= 500), -- що виправити
  approved boolean not null default false,
  rev int not null default 0, -- росте з кожною правкою: схвалюємо саме те, що бачили
  leads int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  live_at timestamptz
);
create index on public.ads (order_id);
-- Відгук на оголошення партнера. Команді видно лише кількість
create table public.ad_leads (
  id uuid primary key default gen_random_uuid(),
  ad_id uuid not null references public.ads(id) on delete cascade,
  tg_id bigint not null references public.bot_users(tg_id) on delete cascade,
  consent_at timestamptz not null,
  info jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (ad_id, tg_id)
);
create index on public.ad_leads (tg_id);
-- Що бот має написати партнерам
create table public.ad_outbox (
  id bigint generated always as identity primary key,
  tg_id bigint,
  kind text not null check (kind in ('code','unpaid','live','fix','soon','ended','lead','erase','test')),
  order_id uuid references public.ad_orders(id) on delete cascade,
  ad_id uuid references public.ads(id) on delete cascade,
  lead_id uuid references public.ad_leads(id) on delete cascade,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  tries int not null default 0,
  sent_at timestamptz,
  error text
);
create index on public.ad_outbox (order_id);
create index on public.ad_outbox (ad_id);
create index on public.ad_outbox (lead_id);
create index on public.ad_outbox (created_at) where sent_at is null and error is null;
-- Ім’я й телефон для партнерів окремо: згоди нашій команді людина тут не давала, тож bot_people їх не показує
alter table public.bot_users add column ad_name text check (char_length(ad_name) <= 100), add column ad_phone text check (char_length(ad_phone) <= 20);

do $$
declare t text;
begin
  foreach t in array array['ad_config','ad_orders','ads','ad_leads','ad_outbox'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke all on function private.bot_mate() from public, anon;
grant execute on function private.bot_mate() to authenticated, service_role;
grant select on public.ad_config to authenticated;
grant insert (id, price, blik, payee, enabled), update (id, price, blik, payee, enabled) on public.ad_config to authenticated;
-- Номер Telegram і відбиток коду застосунок не отримує
grant select (id, no, username, name, email, firm, price, status, created_at, claimed_at, paid_at, paid_by, mailed_at, mail_error, started_at, until) on public.ad_orders to authenticated;
grant select on public.ads to authenticated;
create policy team_all on public.ad_config for all to authenticated using ((select private.bot_mate())) with check ((select private.bot_mate()));
create policy team_select on public.ad_orders for select to authenticated using ((select private.bot_mate()));
create policy team_select on public.ads for select to authenticated using ((select private.bot_mate()) and status <> 'draft'); -- чернетки бачить лише автор
create trigger set_updated_at before update on public.ad_config for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.ads for each row execute function public.set_updated_at();

-- Підписники дізнаються й про оголошення партнерів, тож черга приймає обидва види. Зайве прибирають тригери
alter table public.bot_queue drop constraint bot_queue_vacancy_id_fkey;
alter table public.bot_sent drop constraint bot_sent_vacancy_id_fkey;
create function private.bot_unlist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.bot_queue where vacancy_id = old.id;
  delete from public.bot_sent where vacancy_id = old.id;
  return null;
end $$;
create trigger bot_unlist after delete on public.vacancies for each row execute function private.bot_unlist();
create trigger bot_unlist after delete on public.ads for each row execute function private.bot_unlist();
create function private.ad_enqueue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'live' and old.status <> 'live' then
    insert into public.bot_queue (vacancy_id) values (new.id) on conflict (vacancy_id) do update set due_at = excluded.due_at;
  elsif new.status <> 'live' and old.status = 'live' then delete from public.bot_queue where vacancy_id = new.id;
  end if;
  return null;
end $$;
create trigger ad_enqueue after update on public.ads for each row execute function private.ad_enqueue();
create or replace function public.bot_claim(p_tg bigint, p_ids uuid[]) returns table (vacancy_id uuid)
language sql security definer set search_path = '' as $$
  with n as (insert into public.bot_sent as s (tg_id, vacancy_id)
    select p_tg, i from unnest(p_ids) i where not exists (select 1 from public.applications a where a.tg_id = p_tg and a.vacancy_id = i) and not exists (select 1 from public.ad_leads l where l.tg_id = p_tg and l.ad_id = i)
    on conflict (tg_id, vacancy_id) do update set sent_at = now() where s.sent_at < now() - interval '14 days' returning s.vacancy_id),
  m as (update public.bot_subs set last_at = now() where tg_id = p_tg and exists (select 1 from n))
  select n.vacancy_id from n
$$;

-- Усе, що бачать люди: вакансії команди й оголошення партнерів. bot_vacancies() лишається тільки для своїх
create function public.bot_jobs() returns table (id uuid, title text, city text, rate_min numeric, rate_max numeric, rate_type text, schedule text, contract text, housing boolean, housing_details text, couples text, conditions text, details text, image_url text, ad boolean, look text, photo text, by_name text, by_mail text)
language sql stable security definer set search_path = '' as $$
  select j.id, j.title, j.city, j.rate_min, j.rate_max, j.rate_type, j.schedule, j.contract, j.housing, j.housing_details, j.couples, j.conditions, j.details, j.image_url, j.ad, j.look, j.photo, j.by_name, j.by_mail from (
    select v.*, false as ad, null::text as look, null::text as photo, null::text as by_name, null::text as by_mail, row_number() over () as n from public.bot_vacancies() v
    union all
    select a.id, a.title, a.city, a.rate_min, a.rate_max, a.rate_type, a.schedule, a.contract, a.housing, a.housing_details, a.couples, null, a.details, null, true, a.look, a.photo, o.name || coalesce(', ' || o.firm, ''), o.email, row_number() over (order by a.live_at desc)
    from public.ads a join public.ad_orders o on o.id = a.order_id
    where a.status = 'live' and o.status = 'active' and o.until > now() and exists (select 1 from public.bot_config where enabled)
  ) j order by j.ad, j.n
$$;

create function private.ad_push(p_title text, p_body text) returns void
language sql security definer set search_path = '' as $$ insert into public.push_outbox (owner_id, kind, title, body) select owner_id, 'apply', p_title, left(p_body, 200) from public.bot_config $$;
create function private.ad_access(p_tg bigint) returns public.ad_orders
language sql stable security definer set search_path = '' as $$ select * from public.ad_orders where tg_id = p_tg and status = 'active' and (until is null or until > now()) order by paid_at desc limit 1 $$;

-- ── Для бота ──
create function public.bot_ad_info(p_tg bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', coalesce((select c.enabled from public.ad_config c), false), 'mine', exists (select 1 from public.ad_orders where tg_id = p_tg and status <> 'cancelled'),
    'price', (select c.price from public.ad_config c), 'blik', (select c.blik from public.ad_config c where c.enabled), 'payee', (select c.payee from public.ad_config c where c.enabled))
$$;
create function public.bot_ad_me(p_tg bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'open', (select to_jsonb(o) - 'code_hash' from public.ad_orders o where o.tg_id = p_tg and o.status in ('new','claimed','paid')),
    'access', (select to_jsonb(o) - 'code_hash' from private.ad_access(p_tg) o where o.id is not null),
    'last', (select to_jsonb(o) - 'code_hash' from public.ad_orders o where o.tg_id = p_tg and o.status <> 'cancelled' order by o.no desc limit 1),
    'ads', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('ad', true, 'by_name', o.name || coalesce(', ' || o.firm, '')) order by a.created_at) from public.ads a join public.ad_orders o on o.id = a.order_id where o.tg_id = p_tg), '[]'))
$$;
-- Нове замовлення або правка ще не оплаченого
create function public.bot_ad_order(p_tg bigint, p_name text, p_email text, p_firm text) returns text
language plpgsql security definer set search_path = '' as $$
declare c public.ad_config; o public.ad_orders; a public.ad_orders;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into c from public.ad_config where enabled; if c.id is null then return 'off'; end if;
  select * into o from public.ad_orders where tg_id = p_tg and status in ('new','claimed','paid');
  if o.status in ('claimed','paid') then return 'has'; end if;
  a := private.ad_access(p_tg); if a.id is not null and a.until is null then return 'has'; end if; -- доступ ще й не починався
  if o.id is not null then update public.ad_orders set name = p_name, email = p_email, firm = p_firm, price = c.price where id = o.id;
  else insert into public.ad_orders (tg_id, username, name, email, firm, price) select p_tg, u.username, p_name, p_email, p_firm, c.price from public.bot_users u where u.tg_id = p_tg; end if;
  return 'ok';
end $$;
create function public.bot_ad_paid(p_tg bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders;
begin
  update public.ad_orders set status = 'claimed', claimed_at = now() where tg_id = p_tg and status = 'new' returning * into o;
  if o.id is null then return 'no'; end if;
  perform private.ad_push('Оплата за оголошення: №' || o.no, split_part(btrim(o.name), ' ', 1) || ', ' || trim_scale(o.price) || ' zł. Перевір BLIK і підтверди');
  return 'ok';
end $$;
create function public.bot_ad_cancel(p_tg bigint) returns void
language sql security definer set search_path = '' as $$ update public.ad_orders set status = 'cancelled' where tg_id = p_tg and status = 'new' $$;
-- Інша пошта для коду: шлемо новий, старий більше не діє
create function public.bot_ad_mail(p_tg bigint, p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders;
begin
  select * into o from public.ad_orders where tg_id = p_tg and status = 'paid' for update;
  if o.id is null then return 'no'; end if; if o.mails >= 8 then return 'limit'; end if;
  update public.ad_orders set email = p_email, code_hash = null, mail_error = null where id = o.id;
  if not exists (select 1 from public.ad_outbox where order_id = o.id and kind = 'code' and sent_at is null and error is null and claimed_at is null) then insert into public.ad_outbox (tg_id, kind, order_id) values (p_tg, 'code', o.id); end if;
  return 'ok';
end $$;
create function public.bot_ad_code(p_tg bigint, p_hash text) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders; a public.ad_orders;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into o from public.ad_orders where tg_id = p_tg and status = 'paid' for update;
  if o.id is null then return 'no'; end if;
  if o.tried_at < now() - interval '1 hour' then o.tries := 0; end if;
  if o.tries >= 10 then return 'limit'; end if;
  if o.code_hash is distinct from p_hash then update public.ad_orders set tries = o.tries + 1, tried_at = now() where id = o.id; return 'bad'; end if;
  if o.code_until < now() then return 'old'; end if;
  a := private.ad_access(p_tg); -- продовження додає 30 днів до чинного доступу
  update public.ad_orders set status = 'ended' where tg_id = p_tg and status = 'active';
  update public.ad_orders set status = 'active', code_hash = null, tries = 0, started_at = a.started_at, until = a.until + interval '30 days' where id = o.id;
  update public.ads set order_id = o.id where order_id in (select id from public.ad_orders where tg_id = p_tg);
  return 'ok';
end $$;
create function private.ad_own(p_tg bigint, p_ad uuid) returns public.ads
language sql stable security definer set search_path = '' as $$ select a.* from public.ads a join public.ad_orders o on o.id = a.order_id where a.id = p_ad and o.tg_id = p_tg $$;
create function public.bot_ad_new(p_tg bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.ad_orders; i uuid;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  a := private.ad_access(p_tg); if a.id is null then return null; end if;
  select id into i from public.ads where order_id = a.id and status = 'draft' and title is null limit 1; -- порожню чернетку беремо ще раз
  if i is null and (select count(*) from public.ads where order_id = a.id) < 30 then insert into public.ads (order_id) values (a.id) returning id into i; end if;
  return i;
end $$;
-- Будь-яка правка знімає оголошення з показу до нової перевірки
create function public.bot_ad_set(p_tg bigint, p_ad uuid, p_patch jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare a public.ads; n public.ads;
begin
  select * into a from public.ads where id = (private.ad_own(p_tg, p_ad)).id for update; if a.id is null then return 'no'; end if;
  n := jsonb_populate_record(a, p_patch);
  update public.ads set title = n.title, city = n.city, rate_min = n.rate_min, rate_max = n.rate_max, rate_type = n.rate_type, schedule = n.schedule, contract = n.contract, housing = n.housing, housing_details = case when n.housing then n.housing_details end,
    couples = n.couples, details = n.details, look = n.look, photo = case when n.look = 'own' then n.photo end, status = case when a.status = 'fix' then 'fix' else 'draft' end, approved = false, rev = a.rev + 1 where id = a.id;
  return 'ok';
end $$;
create function public.bot_ad_send(p_tg bigint, p_ad uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders; a public.ads;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  o := private.ad_access(p_tg); a := private.ad_own(p_tg, p_ad); if a.id is null then return 'no'; end if;
  if o.id is null then return 'noaccess'; end if;
  if a.status not in ('draft','fix') then return 'ok'; end if;
  if a.title is null or a.city is null or a.rate_min is null or a.rate_type is null or a.schedule is null or a.contract is null or a.details is null or a.look is null or (a.look = 'own' and a.photo is null) then return 'empty'; end if;
  if (select count(*) from public.ads where order_id = o.id and status in ('review','live')) >= 5 then return 'limit'; end if;
  update public.ads set status = 'review', note = null where id = a.id;
  perform private.ad_push('Оголошення на перевірку', a.title || ', ' || a.city);
  return 'ok';
end $$;
create function private.ad_go(p_ad uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.ads set status = 'live', approved = true, note = null, live_at = now() where id = p_ad;
  update public.ad_orders set started_at = coalesce(started_at, now()), until = coalesce(until, now() + interval '30 days') where id = (select order_id from public.ads where id = p_ad);
end $$;
-- p_act: off — зняти (з перевірки або з показу), on — повернути без змін, del — стерти
create function public.bot_ad_do(p_tg bigint, p_ad uuid, p_act text) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders; a public.ads;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into a from public.ads where id = (private.ad_own(p_tg, p_ad)).id for update; if a.id is null then return 'no'; end if;
  if p_act = 'off' and a.status in ('live','review') then update public.ads set status = case when a.status = 'live' then 'off' else 'draft' end where id = a.id;
  elsif p_act = 'del' and a.status <> 'live' then delete from public.ads where id = a.id;
  elsif p_act = 'on' and a.status = 'off' and a.approved then
    o := private.ad_access(p_tg); if o.id is null then return 'noaccess'; end if;
    if (select count(*) from public.ads where order_id = o.id and status in ('review','live')) >= 5 then return 'limit'; end if;
    perform private.ad_go(a.id);
  end if;
  return 'ok';
end $$;
create function public.bot_ad_apply(p_tg bigint, p_ad uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.bot_users; l uuid; t bigint;
begin
  select * into u from public.bot_users where tg_id = p_tg for update;
  if coalesce(u.ad_name, u.name) is null or coalesce(u.ad_phone, u.phone) is null or u.data->>'adok' is distinct from p_ad::text then return 'incomplete'; end if;
  if not exists (select 1 from public.bot_jobs() j where j.id = p_ad and j.ad) then return 'closed'; end if;
  if exists (select 1 from public.ad_leads where tg_id = p_tg and ad_id = p_ad) then return 'dup'; end if;
  if (select count(*) from public.ad_leads where tg_id = p_tg and created_at > now() - interval '1 day') >= 10 then return 'limit'; end if;
  insert into public.ad_leads (ad_id, tg_id, consent_at, info) values (p_ad, p_tg, now(), jsonb_strip_nulls(jsonb_build_object('who', u.data->'who', 'housing', u.data->'housing', 'start', u.data->'start'))) returning id into l;
  update public.ads set leads = leads + 1 where id = p_ad;
  select o.tg_id into t from public.ads a join public.ad_orders o on o.id = a.order_id where a.id = p_ad;
  insert into public.ad_outbox (tg_id, kind, ad_id, lead_id) values (t, 'lead', p_ad, l);
  return 'ok';
end $$;
create or replace function public.bot_mine(p_tg bigint) returns table (title text, city text, status text)
language sql stable security definer set search_path = '' as $$
  select m.t, m.c, m.s from (
    select coalesce(v.title, 'Вакансію закрито') t, coalesce(v.city, '') c, case when c.vacancy_id is distinct from a.vacancy_id then 'new' else c.status end s, a.created_at d
    from public.applications a join public.candidates c on c.id = a.candidate_id left join public.vacancies v on v.id = a.vacancy_id where a.tg_id = p_tg
    union all select d.title, d.city, 'new', l.created_at from public.ad_leads l join public.ads d on d.id = l.ad_id where l.tg_id = p_tg
  ) m order by m.d desc limit 20
$$;
-- «Видалити мої дані»: партнерам, які отримали відгук, пишемо стерти його. Якщо людина сама партнер, знімаємо її оголошення
create function public.bot_ad_forget(p_tg bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare hit boolean;
begin
  insert into public.ad_outbox (tg_id, kind, data) select o.tg_id, 'erase', jsonb_build_object('name', coalesce(u.ad_name, u.name), 'phone', coalesce(u.ad_phone, u.phone), 'title', a.title)
    from public.ad_leads l join public.ads a on a.id = l.ad_id join public.ad_orders o on o.id = a.order_id join public.bot_users u on u.tg_id = l.tg_id where l.tg_id = p_tg and o.tg_id is not null and o.tg_id <> p_tg;
  hit := found;
  delete from public.ad_leads where tg_id = p_tg;
  delete from public.ads where order_id in (select id from public.ad_orders where tg_id = p_tg);
  delete from public.ad_outbox where tg_id = p_tg;
  update public.ad_orders set tg_id = null, username = null, name = 'Дані видалено', email = null, firm = null, code_hash = null, status = case when status in ('new','claimed','paid') then 'cancelled' else 'ended' end where tg_id = p_tg;
  return hit;
end $$;
create function public.bot_ad_pic(p_ad uuid, p_key uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$ select to_jsonb(a) || '{"ad":true}' from public.ads a where a.id = p_ad and (p_key is null or a.photo_key = p_key) $$;
create function public.bot_ad_outbox() returns table (m jsonb)
language sql security definer set search_path = '' as $$
  with c as (update public.ad_outbox x set claimed_at = now(), tries = x.tries + 1 where x.id in (
    select id from public.ad_outbox where sent_at is null and error is null and tries < 5 and created_at > now() - interval '2 days' and (claimed_at is null or claimed_at < now() - interval '4 minutes') order by id limit 50 for update skip locked) returning x.*)
  select to_jsonb(c) || jsonb_build_object('lang', p.lang, 'no', o.no, 'email', o.email, 'name', o.name, 'until', o.until, 'title', a.title, 'note', a.note, 'city', a.city,
    'lead', case when l.id is not null then jsonb_build_object('name', coalesce(u.ad_name, u.name), 'phone', coalesce(u.ad_phone, u.phone), 'username', u.username, 'lang', u.lang, 'info', l.info) end)
  from c left join public.bot_users p on p.tg_id = c.tg_id left join public.ads a on a.id = c.ad_id left join public.ad_orders o on o.id = coalesce(c.order_id, a.order_id)
    left join public.ad_leads l on l.id = c.lead_id left join public.bot_users u on u.tg_id = l.tg_id order by c.id
$$;
create function public.bot_ad_done(p_id bigint, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.ad_outbox;
begin
  update public.ad_outbox set sent_at = case when p_error is null then now() end, error = p_error, data = '{}' where id = p_id returning * into x;
  if p_error is not null and x.kind = 'lead' then perform private.ad_push('Партнер не отримав відгук', 'Бот не зміг написати рекрутеру. Відкрий «Оголошення рекрутерів»'); end if;
end $$;
-- Бот вигадує код, сюди кладе лише відбиток. false — слати вже не треба або забагато листів
create function public.bot_ad_hash(p_order uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.ad_orders set code_hash = p_hash, code_until = now() + interval '14 days', mails = mails + 1, tries = 0 where id = p_order and status = 'paid' and mails < 12 and email is not null;
  if not found then update public.ad_orders set mail_error = 'limit' where id = p_order and status = 'paid'; return false; end if;
  return true;
end $$;
create function public.bot_ad_mailed(p_order uuid, p_state text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_order is not null then update public.ad_orders set mailed_at = case when p_state = 'ok' then now() else mailed_at end, mail_error = nullif(p_state, 'ok') where id = p_order; end if;
  insert into public.ad_config (id, mail_state, mail_at) values (true, p_state, now()) on conflict (id) do update set mail_state = excluded.mail_state, mail_at = excluded.mail_at;
  if p_order is not null and p_state <> 'ok' then perform private.ad_push('Код не надіслано', 'Лист рекрутеру не пішов. Відкрий «Оголошення рекрутерів»'); end if;
end $$;

-- ── Для застосунку: лише команда бота ──
create function public.ad_act(p_order uuid, p_act text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders;
begin
  if not private.bot_mate() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  select * into o from public.ad_orders where id = p_order for update;
  if o.id is null then raise exception 'Замовлення вже немає. Онови екран.' using errcode = 'P0001'; end if;
  if p_act = 'paid' and o.status in ('new','claimed') then
    update public.ad_orders set status = 'paid', paid_at = now(), paid_by = (select auth.uid()), mail_error = null where id = o.id;
    insert into public.ad_outbox (tg_id, kind, order_id) values (o.tg_id, 'code', o.id);
  elsif p_act = 'resend' and o.status = 'paid' then
    if exists (select 1 from public.ad_outbox where order_id = o.id and kind = 'code' and created_at > now() - interval '1 minute') then raise exception 'Лист щойно надсилали. Зачекай хвилину.' using errcode = 'P0001'; end if;
    update public.ad_orders set mail_error = null, mailed_at = null where id = o.id;
    insert into public.ad_outbox (tg_id, kind, order_id) values (o.tg_id, 'code', o.id);
  elsif p_act = 'unpaid' and o.status = 'claimed' then
    update public.ad_orders set status = 'new', claimed_at = null where id = o.id;
    insert into public.ad_outbox (tg_id, kind, order_id) values (o.tg_id, 'unpaid', o.id);
  elsif p_act = 'drop' and o.status = 'new' then update public.ad_orders set status = 'cancelled' where id = o.id; return;
  else raise exception 'Стан замовлення вже змінився. Онови екран.' using errcode = 'P0001'; end if;
  perform private.bot_ping();
end $$;
create function public.ad_judge(p_ad uuid, p_rev int, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.ads; o public.ad_orders; n text := btrim(coalesce(p_note, ''));
begin
  if not private.bot_mate() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  select * into a from public.ads where id = p_ad for update;
  if a.id is null or a.rev <> p_rev or not (a.status = 'review' or (a.status = 'live' and not p_ok)) then raise exception 'Рекрутер уже змінив оголошення. Онови екран.' using errcode = 'P0001'; end if;
  select * into o from public.ad_orders where id = a.order_id for update;
  if p_ok then
    if o.status <> 'active' or o.until <= now() then raise exception 'Доступ цього рекрутера закінчився.' using errcode = 'P0001'; end if;
    perform private.ad_go(a.id);
  else
    if char_length(n) < 3 or char_length(n) > 500 then raise exception 'Напиши, що виправити (до 500 знаків).' using errcode = 'P0001'; end if;
    update public.ads set status = 'fix', note = n, approved = false where id = a.id;
  end if;
  insert into public.ad_outbox (tg_id, kind, ad_id) values (o.tg_id, case when p_ok then 'live' else 'fix' end, a.id);
  perform private.bot_ping();
end $$;
create function public.ad_mail_test() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.bot_mate() then raise exception 'Немає доступу' using errcode = '42501'; end if;
  if exists (select 1 from public.ad_outbox where kind = 'test' and created_at > now() - interval '1 minute') then raise exception 'Щойно перевіряли. Зачекай хвилину.' using errcode = 'P0001'; end if;
  insert into public.ad_config (id, mail_state) values (true, 'wait') on conflict (id) do update set mail_state = 'wait';
  insert into public.ad_outbox (kind) values ('test');
  perform private.bot_ping();
end $$;

-- Удень: нагадує за 3 дні, знімає після закінчення, прибирає покинуте
create function private.ad_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if extract(hour from now() at time zone 'Europe/Warsaw') not between 9 and 19 then return; end if;
  with s as (update public.ad_orders set warned = true where status = 'active' and not warned and until > now() and until < now() + interval '3 days' returning id, tg_id)
  insert into public.ad_outbox (tg_id, kind, order_id) select tg_id, 'soon', id from s;
  with e as (update public.ad_orders set status = 'ended' where status = 'active' and until <= now() returning id, tg_id),
    f as (update public.ads set status = case when status = 'live' then 'off' else 'draft' end where status in ('live','review') and order_id in (select id from e))
  insert into public.ad_outbox (tg_id, kind, order_id) select tg_id, 'ended', id from e;
  delete from public.ad_orders where (status = 'new' and created_at < now() - interval '14 days') or (status = 'cancelled' and paid_at is null and created_at < now() - interval '30 days');
  delete from public.ad_outbox where created_at < now() - interval '7 days';
  if exists (select 1 from public.ad_outbox where sent_at is null and error is null and claimed_at is null) then perform private.bot_ping(); end if;
end $$;
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and (p.proname like 'bot\_ad\_%' or p.proname in ('bot_jobs','ad_act','ad_judge','ad_mail_test'))) or (n.nspname = 'private' and p.proname in ('ad_push','ad_access','ad_own','ad_go','ad_tick','ad_enqueue','bot_unlist')) loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    if f ~ '^(public\.)?bot_' then execute 'grant execute on function ' || f || ' to service_role'; end if;
  end loop;
end $$;
grant execute on function public.ad_act(uuid, text), public.ad_judge(uuid, int, boolean, text), public.ad_mail_test() to authenticated;
select cron.schedule('ad-tick', '7 * * * *', $$select private.ad_tick()$$);
select cron.schedule('ad-send', '*/5 * * * *', $$select private.bot_ping() where exists (select 1 from public.ad_outbox where sent_at is null and error is null and tries < 5 and created_at > now() - interval '2 days' and coalesce(claimed_at, created_at) < now() - interval '4 minutes')$$);
