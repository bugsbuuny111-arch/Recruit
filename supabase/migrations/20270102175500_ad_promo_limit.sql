-- Акція лише для перших promo_max нових рекрутерів. Місце займає замовлення на 90 днів, доки його не скасовано; оплачене — назавжди.
alter table public.ad_config add column promo_max int not null default 5 check (promo_max between 1 and 1000);
grant insert (promo_max), update (promo_max) on public.ad_config to authenticated;
create function private.ad_promo_used(p_tg bigint) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ad_orders where days = 90 and (status <> 'cancelled' or paid_at is not null) and tg_id is distinct from p_tg
$$;
revoke all on function private.ad_promo_used(bigint) from public, anon, authenticated;
create or replace function private.ad_days(p_tg bigint, p_email text) returns int
language sql stable security definer set search_path = '' as $$
  select case when coalesce((select c.promo and private.ad_promo_used(p_tg) < c.promo_max from public.ad_config c), false) and not exists (select 1 from public.ad_orders o where o.paid_at is not null and (o.tg_id = p_tg or lower(o.email) = lower(p_email))) then 90 else 30 end
$$;
create or replace function public.bot_ad_info(p_tg bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', coalesce((select c.enabled from public.ad_config c), false), 'mine', exists (select 1 from public.ad_orders where tg_id = p_tg and status <> 'cancelled'),
    'days', private.ad_days(p_tg, null), 'promo', (select c.promo_max from public.ad_config c), 'left', (select greatest(c.promo_max - private.ad_promo_used(p_tg), 0) from public.ad_config c), 'price', (select c.price from public.ad_config c), 'blik', (select c.blik from public.ad_config c where c.enabled), 'payee', (select c.payee from public.ad_config c where c.enabled))
$$;
create or replace function public.bot_ad_order(p_tg bigint, p_name text, p_email text, p_firm text) returns text
language plpgsql security definer set search_path = '' as $$
declare c public.ad_config; o public.ad_orders; a public.ad_orders;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into c from public.ad_config where enabled for update; if c.id is null then return 'off'; end if;
  select * into o from public.ad_orders where tg_id = p_tg and status in ('new','claimed','paid');
  if o.status in ('claimed','paid') then return 'has'; end if;
  a := private.ad_access(p_tg); if a.id is not null and a.until is null then return 'has'; end if; -- доступ ще й не починався
  if o.id is not null then update public.ad_orders set name = p_name, email = p_email, firm = p_firm, price = c.price, days = private.ad_days(p_tg, p_email) where id = o.id;
  else insert into public.ad_orders (tg_id, username, name, email, firm, price, days) select p_tg, u.username, p_name, p_email, p_firm, c.price, private.ad_days(p_tg, p_email) from public.bot_users u where u.tg_id = p_tg; end if;
  return 'ok';
end $$;
create or replace function private.ad_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if extract(hour from now() at time zone 'Europe/Warsaw') not between 9 and 19 then return; end if;
  with s as (update public.ad_orders set warned = true where status = 'active' and not warned and until > now() and until < now() + interval '3 days' returning id, tg_id)
  insert into public.ad_outbox (tg_id, kind, order_id) select tg_id, 'soon', id from s;
  with e as (update public.ad_orders set status = 'ended' where status = 'active' and until <= now() returning id, tg_id),
    f as (update public.ads set status = case when status = 'live' then 'off' else 'draft' end where status in ('live','review') and order_id in (select id from e))
  insert into public.ad_outbox (tg_id, kind, order_id) select tg_id, 'ended', id from e;
  update public.ad_orders set status = 'cancelled' where status = 'new' and days = 90 and created_at < now() - interval '3 days'; -- місце за акцією без оплати тримаємо 3 дні
  delete from public.ad_orders where (status = 'new' and created_at < now() - interval '14 days') or (status = 'cancelled' and paid_at is null and created_at < now() - interval '30 days');
  delete from public.ad_outbox where created_at < now() - interval '7 days';
  if exists (select 1 from public.ad_outbox where sent_at is null and error is null and claimed_at is null) then perform private.bot_ping(); end if;
end $$;
