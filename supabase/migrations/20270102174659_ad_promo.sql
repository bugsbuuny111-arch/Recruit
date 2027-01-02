-- Акція для нових рекрутерів: перше замовлення діє 90 днів за ціною 30. Вимикач — ad_config.promo.
alter table public.ad_config add column promo boolean not null default true;
alter table public.ad_orders add column days int not null default 30 check (days in (30, 90));
grant insert (promo), update (promo) on public.ad_config to authenticated;
grant select (days) on public.ad_orders to authenticated;
-- Новий: ще не платив ні з цього Telegram, ні з цієї пошти
create function private.ad_days(p_tg bigint, p_email text) returns int
language sql stable security definer set search_path = '' as $$
  select case when coalesce((select c.promo from public.ad_config c), false) and not exists (select 1 from public.ad_orders o where o.paid_at is not null and (o.tg_id = p_tg or lower(o.email) = lower(p_email))) then 90 else 30 end
$$;
revoke all on function private.ad_days(bigint, text) from public, anon, authenticated;
create or replace function public.bot_ad_info(p_tg bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', coalesce((select c.enabled from public.ad_config c), false), 'mine', exists (select 1 from public.ad_orders where tg_id = p_tg and status <> 'cancelled'),
    'days', private.ad_days(p_tg, null), 'price', (select c.price from public.ad_config c), 'blik', (select c.blik from public.ad_config c where c.enabled), 'payee', (select c.payee from public.ad_config c where c.enabled))
$$;
create or replace function public.bot_ad_order(p_tg bigint, p_name text, p_email text, p_firm text) returns text
language plpgsql security definer set search_path = '' as $$
declare c public.ad_config; o public.ad_orders; a public.ad_orders;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into c from public.ad_config where enabled; if c.id is null then return 'off'; end if;
  select * into o from public.ad_orders where tg_id = p_tg and status in ('new','claimed','paid');
  if o.status in ('claimed','paid') then return 'has'; end if;
  a := private.ad_access(p_tg); if a.id is not null and a.until is null then return 'has'; end if; -- доступ ще й не починався
  if o.id is not null then update public.ad_orders set name = p_name, email = p_email, firm = p_firm, price = c.price, days = private.ad_days(p_tg, p_email) where id = o.id;
  else insert into public.ad_orders (tg_id, username, name, email, firm, price, days) select p_tg, u.username, p_name, p_email, p_firm, c.price, private.ad_days(p_tg, p_email) from public.bot_users u where u.tg_id = p_tg; end if;
  return 'ok';
end $$;
create or replace function public.bot_ad_code(p_tg bigint, p_hash text) returns text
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
  a := private.ad_access(p_tg); -- продовження додає дні замовлення до чинного доступу
  update public.ad_orders set status = 'ended' where tg_id = p_tg and status = 'active';
  update public.ad_orders set status = 'active', code_hash = null, tries = 0, started_at = a.started_at, until = a.until + make_interval(days => o.days) where id = o.id;
  update public.ads set order_id = o.id where order_id in (select id from public.ad_orders where tg_id = p_tg);
  return 'ok';
end $$;
create or replace function private.ad_go(p_ad uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.ads set status = 'live', approved = true, note = null, live_at = now() where id = p_ad;
  update public.ad_orders set started_at = coalesce(started_at, now()), until = coalesce(until, now() + make_interval(days => days)) where id = (select order_id from public.ads where id = p_ad);
end $$;
-- Кількість оголошень необмежена: кожне однаково перевіряє команда
create or replace function public.bot_ad_send(p_tg bigint, p_ad uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders; a public.ads;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  o := private.ad_access(p_tg); a := private.ad_own(p_tg, p_ad); if a.id is null then return 'no'; end if;
  if o.id is null then return 'noaccess'; end if;
  if a.status not in ('draft','fix') then return 'ok'; end if;
  if a.title is null or a.city is null or a.rate_min is null or a.rate_type is null or a.schedule is null or a.contract is null or a.details is null or a.look is null or (a.look = 'own' and a.photo is null) then return 'empty'; end if;
  update public.ads set status = 'review', note = null where id = a.id;
  perform private.ad_push('Оголошення на перевірку', a.title || ', ' || a.city);
  return 'ok';
end $$;
create or replace function public.bot_ad_do(p_tg bigint, p_ad uuid, p_act text) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders; a public.ads;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into a from public.ads where id = (private.ad_own(p_tg, p_ad)).id for update; if a.id is null then return 'no'; end if;
  if p_act = 'off' and a.status in ('live','review') then update public.ads set status = case when a.status = 'live' then 'off' else 'draft' end where id = a.id;
  elsif p_act = 'del' and a.status <> 'live' then delete from public.ads where id = a.id;
  elsif p_act = 'on' and a.status = 'off' and a.approved then
    o := private.ad_access(p_tg); if o.id is null then return 'noaccess'; end if;
    perform private.ad_go(a.id);
  end if;
  return 'ok';
end $$;
create or replace function public.bot_ad_new(p_tg bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.ad_orders; i uuid;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  a := private.ad_access(p_tg); if a.id is null then return null; end if;
  select id into i from public.ads where order_id = a.id and status = 'draft' and title is null limit 1; -- порожню чернетку беремо ще раз
  if i is null then insert into public.ads (order_id) values (a.id) returning id into i; end if;
  return i;
end $$;
