-- Детальний опис для людей у боті. Поле description лишається внутрішнім.
alter table public.vacancies add column details text check (char_length(details) <= 3000);

drop function public.bot_vacancies();
create function public.bot_vacancies() returns table (id uuid, title text, city text, rate_min numeric, rate_max numeric, rate_type text, schedule text, housing boolean, housing_details text, couples text, conditions text, details text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.title, v.city, v.rate_min, v.rate_max, v.rate_type, v.schedule, v.housing,
    case when not exists (select 1 from public.agencies a where a.owner_id in (select private.space(b.owner_id)) and char_length(btrim(a.name)) > 2 and position(lower(btrim(a.name)) in lower(v.housing_details)) > 0) then v.housing_details end,
    v.couples, v.conditions, v.details
  from public.bot_config b join public.vacancies v on v.owner_id in (select private.space(b.owner_id))
  where b.enabled and v.status = 'active' and v.in_bot order by v.created_at desc
$$;

-- Картинка вакансії вже лежить у Telegram: пам’ятаємо її номер, щоб не малювати щоразу
create table public.bot_cards (
  key text primary key check (char_length(key) = 64),
  file_id text not null check (char_length(file_id) <= 300),
  created_at timestamptz not null default now()
);
alter table public.bot_cards enable row level security;
revoke all on public.bot_cards from anon, authenticated;
grant all on public.bot_cards to service_role;
create function public.bot_card(p_key text, p_file text default null) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if p_file is not null then
    delete from public.bot_cards where created_at < now() - interval '60 days';
    insert into public.bot_cards (key, file_id) values (p_key, p_file) on conflict (key) do update set file_id = excluded.file_id, created_at = now();
  end if;
  return (select file_id from public.bot_cards where key = p_key);
end $$;
revoke all on function public.bot_vacancies(), public.bot_card(text, text) from public, anon, authenticated;
grant execute on function public.bot_vacancies(), public.bot_card(text, text) to service_role;
