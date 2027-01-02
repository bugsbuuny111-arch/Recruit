-- Особистий кабінет рекрутера: кандидати, оплати, свої дані. Кандидатів бачить лише рекрутер, якому людина дала згоду; команді — тільки кількість.
alter table public.ad_leads add column name text, add column phone text, add column username text, -- те, що людина надіслала саме цьому рекрутеру
  add column state text not null default 'new' check (state in ('new','talk','hired','no'));
update public.ad_leads l set name = coalesce(u.ad_name, u.name), phone = coalesce(u.ad_phone, u.phone), username = u.username from public.bot_users u where u.tg_id = l.tg_id;
create or replace function public.bot_ad_apply(p_tg bigint, p_ad uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.bot_users; l uuid; t bigint;
begin
  select * into u from public.bot_users where tg_id = p_tg for update;
  if coalesce(u.ad_name, u.name) is null or coalesce(u.ad_phone, u.phone) is null or u.data->>'adok' is distinct from p_ad::text then return 'incomplete'; end if;
  if not exists (select 1 from public.bot_jobs() j where j.id = p_ad and j.ad) then return 'closed'; end if;
  if exists (select 1 from public.ad_leads where tg_id = p_tg and ad_id = p_ad) then return 'dup'; end if;
  if (select count(*) from public.ad_leads where tg_id = p_tg and created_at > now() - interval '1 day') >= 10 then return 'limit'; end if;
  insert into public.ad_leads (ad_id, tg_id, consent_at, name, phone, username, info) values (p_ad, p_tg, now(), coalesce(u.ad_name, u.name), coalesce(u.ad_phone, u.phone), u.username, jsonb_strip_nulls(jsonb_build_object('who', u.data->'who', 'housing', u.data->'housing', 'start', u.data->'start'))) returning id into l;
  update public.ads set leads = leads + 1 where id = p_ad;
  select o.tg_id into t from public.ads a join public.ad_orders o on o.id = a.order_id where a.id = p_ad;
  insert into public.ad_outbox (tg_id, kind, ad_id, lead_id) values (t, 'lead', p_ad, l);
  return 'ok';
end $$;
create function public.bot_ad_cab(p_tg bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'people', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (select l.id, l.name, l.phone, l.username, l.info, l.state, l.created_at as at, a.title, a.city, u.lang
      from public.ad_leads l join public.ads a on a.id = l.ad_id join public.ad_orders o on o.id = a.order_id join public.bot_users u on u.tg_id = l.tg_id where o.tg_id = p_tg order by l.created_at desc limit 300) x), '[]'),
    'pays', coalesce((select jsonb_agg(jsonb_build_object('no', o.no, 'price', o.price, 'days', o.days, 'at', o.paid_at) order by o.no desc) from public.ad_orders o where o.tg_id = p_tg and o.paid_at is not null), '[]'))
$$;
-- p_state: new, talk, hired, no або del — стерти (напр. на прохання людини)
create function public.bot_ad_lead(p_tg bigint, p_lead uuid, p_state text) returns text
language plpgsql security definer set search_path = '' as $$
declare i uuid;
begin
  select l.id into i from public.ad_leads l join public.ads a on a.id = l.ad_id join public.ad_orders o on o.id = a.order_id where l.id = p_lead and o.tg_id = p_tg;
  if i is null or p_state is null or p_state not in ('new','talk','hired','no','del') then return 'closed'; end if;
  if p_state = 'del' then delete from public.ad_leads where id = i; else update public.ad_leads set state = p_state where id = i; end if;
  return 'ok';
end $$;
-- Ім’я й фірму видно людям, тож команда дізнається про зміну. Пошту, на яку вже пішов код, міняє bot_ad_mail
create function public.bot_ad_profile(p_tg bigint, p_name text, p_email text, p_firm text) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.ad_orders;
begin
  perform 1 from public.bot_users where tg_id = p_tg for update;
  select * into o from public.ad_orders where tg_id = p_tg and status <> 'cancelled' order by (status = 'active') desc, no desc limit 1; if o.id is null then return 'closed'; end if;
  update public.ad_orders set name = p_name, firm = p_firm, email = case when status = 'paid' then email else p_email end where tg_id = p_tg and status <> 'cancelled';
  if (o.name, o.firm) is distinct from (p_name, p_firm) then perform private.ad_push('Рекрутер змінив дані', 'Замовлення №' || o.no || ': нове ім’я або фірма. Перевір в «Оголошення рекрутерів»'); end if;
  return 'ok';
end $$;
do $$
declare f text;
begin
  foreach f in array array['public.bot_ad_cab(bigint)','public.bot_ad_lead(bigint,uuid,text)','public.bot_ad_profile(bigint,text,text,text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
