-- Тип договору для людей і мова бота
alter table public.vacancies add column contract text check (contract in ('zlecenie','o_prace','tymczasowa','b2b'));
alter table public.bot_users add column lang text check (lang in ('uk','pl','ru','en'));

-- Назву агенції прибираємо з усіх полів, які бачать люди, а не лише з житла
drop function public.bot_vacancies();
create function public.bot_vacancies() returns table (id uuid, title text, city text, rate_min numeric, rate_max numeric, rate_type text, schedule text, contract text, housing boolean, housing_details text, couples text, conditions text, details text)
language sql stable security definer set search_path = '' as $$
  with a as (select lower(btrim(g.name)) n from public.agencies g join public.bot_config b on g.owner_id in (select private.space(b.owner_id)) where char_length(btrim(g.name)) > 2)
  select v.id, v.title, v.city, v.rate_min, v.rate_max, v.rate_type,
    case when not exists (select 1 from a where position(a.n in lower(v.schedule)) > 0) then v.schedule end, v.contract, v.housing,
    case when not exists (select 1 from a where position(a.n in lower(v.housing_details)) > 0) then v.housing_details end, v.couples,
    case when not exists (select 1 from a where position(a.n in lower(v.conditions)) > 0) then v.conditions end,
    case when not exists (select 1 from a where position(a.n in lower(v.details)) > 0) then v.details end
  from public.bot_config b join public.vacancies v on v.owner_id in (select private.space(b.owner_id))
  where b.enabled and v.status = 'active' and v.in_bot order by v.created_at desc
$$;
revoke all on function public.bot_vacancies() from public, anon, authenticated;
grant execute on function public.bot_vacancies() to service_role;
