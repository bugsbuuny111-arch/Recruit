-- Переклади вакансій для бота: {"pl":{"title":"…","details":"…"},"ru":{…},"en":{…}}. Оригінал лишається в самій вакансії.
alter table public.vacancies add column tr jsonb not null default '{}';
create function private.vacancy_tr() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f text; l text; k text; x text; fs constant text[] := array['title','city','schedule','housing_details','conditions','details'];
begin
  new.tr := coalesce(new.tr, '{}');
  -- Змінили текст, а переклад ні: старий переклад цього поля вже неправда, показуємо оригінал
  if tg_op = 'UPDATE' and new.tr = old.tr then
    foreach f in array fs loop
      if to_jsonb(new)->f is distinct from to_jsonb(old)->f then
        foreach l in array array['pl','ru','en'] loop new.tr := new.tr #- array[l, f]; end loop;
      end if;
    end loop;
  end if;
  if jsonb_typeof(new.tr) <> 'object' then raise exception 'tr має бути об’єктом' using errcode = '22023'; end if;
  for l in select jsonb_object_keys(new.tr) loop
    if l not in ('pl','ru','en') or jsonb_typeof(new.tr->l) <> 'object' then raise exception 'tr: мови pl, ru, en' using errcode = '22023'; end if;
    for k, x in select * from jsonb_each_text(new.tr->l) loop
      if k <> all (fs) or jsonb_typeof(new.tr->l->k) <> 'string' or char_length(x) > 5000 then raise exception 'tr: неправильне поле %', k using errcode = '22023'; end if;
    end loop;
  end loop;
  return new;
end $$;
revoke all on function private.vacancy_tr() from public, anon, authenticated;
create trigger vacancy_tr before insert or update on public.vacancies for each row execute function private.vacancy_tr();

-- Поля з назвою агенції ховаємо й у перекладі, як bot_vacancies() в оригіналі
create function private.bot_tr(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with a as (select lower(btrim(g.name)) n from public.agencies g join public.bot_config b on g.owner_id in (select private.space(b.owner_id)) where char_length(btrim(g.name)) > 2)
  select jsonb_object_agg(l.key, (select coalesce(jsonb_object_agg(f.key, f.value), '{}') from jsonb_each_text(l.value) f
    where f.key in ('title','city') or not exists (select 1 from a where position(a.n in lower(f.value)) > 0)))
  from public.vacancies v, jsonb_each(v.tr) l where v.id = p_id
$$;
revoke all on function private.bot_tr(uuid) from public, anon, authenticated;
drop function public.bot_jobs();
create function public.bot_jobs() returns table (id uuid, title text, city text, rate_min numeric, rate_max numeric, rate_type text, schedule text, contract text, housing boolean, housing_details text, couples text, conditions text, details text, image_url text, ad boolean, look text, photo text, by_name text, by_mail text, tr jsonb)
language sql stable security definer set search_path = '' as $$
  select j.id, j.title, j.city, j.rate_min, j.rate_max, j.rate_type, j.schedule, j.contract, j.housing, j.housing_details, j.couples, j.conditions, j.details, j.image_url, j.ad, j.look, j.photo, j.by_name, j.by_mail, case when not j.ad then private.bot_tr(j.id) end from (
    select v.*, false as ad, null::text as look, null::text as photo, null::text as by_name, null::text as by_mail, row_number() over () as n from public.bot_vacancies() v
    union all
    select a.id, a.title, a.city, a.rate_min, a.rate_max, a.rate_type, a.schedule, a.contract, a.housing, a.housing_details, a.couples, null, a.details, null, true, a.look, a.photo, o.name || coalesce(', ' || o.firm, ''), o.email, row_number() over (order by a.live_at desc)
    from public.ads a join public.ad_orders o on o.id = a.order_id
    where a.status = 'live' and o.status = 'active' and o.until > now() and exists (select 1 from public.bot_config where enabled)
  ) j order by j.ad, j.n
$$;
revoke all on function public.bot_jobs() from public, anon, authenticated;
grant execute on function public.bot_jobs() to service_role;
