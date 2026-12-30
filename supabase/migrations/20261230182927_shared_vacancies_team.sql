-- Команда: спільні вакансії та агенції. Кандидати, пости, комісії й ключі лишаються особистими.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table public.team_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40)
);
create index on public.team_members (team_id);

-- Я сам і всі з моєї команди
create function private.space(p_user uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p_user where p_user is not null
  union
  select b.user_id from public.team_members a join public.team_members b on b.team_id = a.team_id where a.user_id = p_user
$$;
revoke all on function private.space(uuid) from public, anon;
grant execute on function private.space(uuid) to authenticated, service_role;

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
revoke all on public.teams, public.team_members from anon, authenticated;
grant all on public.teams, public.team_members to service_role;
grant select on public.team_members to authenticated;
grant update (display_name) on public.team_members to authenticated;
create policy team_select on public.team_members for select to authenticated
  using (user_id in (select private.space((select auth.uid()))));
create policy own_name on public.team_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Вакансії та агенції: читає й редагує команда, видаляє лише автор
do $$
declare t text;
begin
  foreach t in array array['agencies','vacancies'] loop
    execute format('drop policy owner_all on public.%I', t);
    execute format('create policy team_select on public.%I for select to authenticated using (owner_id in (select private.space((select auth.uid()))))', t);
    execute format('create policy own_insert on public.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t);
    execute format('create policy team_update on public.%I for update to authenticated using (owner_id in (select private.space((select auth.uid())))) with check (owner_id in (select private.space((select auth.uid()))))', t);
    execute format('create policy own_delete on public.%I for delete to authenticated using (owner_id = (select auth.uid()))', t);
  end loop;
end $$;

create function private.keep_owner() returns trigger
language plpgsql set search_path = '' as $$
begin new.owner_id = old.owner_id; return new; end $$;
create trigger keep_owner before update on public.agencies for each row execute function private.keep_owner();
create trigger keep_owner before update on public.vacancies for each row execute function private.keep_owner();

-- Посилання тепер можуть вести на записи партнера, тож власника перевіряє тригер
alter table public.vacancies drop constraint vacancies_owner_id_agency_id_fkey,
  add constraint vacancies_agency_id_fkey foreign key (agency_id) references public.agencies(id) on delete set null;
alter table public.candidates drop constraint candidates_owner_id_agency_id_fkey, drop constraint candidates_owner_id_vacancy_id_fkey,
  add constraint candidates_agency_id_fkey foreign key (agency_id) references public.agencies(id) on delete set null,
  add constraint candidates_vacancy_id_fkey foreign key (vacancy_id) references public.vacancies(id) on delete set null;
alter table public.commissions drop constraint commissions_owner_id_agency_id_fkey,
  add constraint commissions_agency_id_fkey foreign key (agency_id) references public.agencies(id) on delete set null;
-- Якщо автор видалить вакансію, пости партнера не зникнуть
alter table public.publications alter column vacancy_id drop not null;
alter table public.publications drop constraint publications_owner_id_vacancy_id_fkey,
  add constraint publications_vacancy_id_fkey foreign key (vacancy_id) references public.vacancies(id) on delete set null;

create function private.check_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
begin
  if n->>'agency_id' is not null and n->>'agency_id' is distinct from o->>'agency_id' and not exists (
    select 1 from public.agencies a where a.id = (n->>'agency_id')::uuid and a.owner_id in (select private.space(new.owner_id)))
  then raise exception 'agency not found' using errcode = '23503'; end if;
  if n->>'vacancy_id' is not null and n->>'vacancy_id' is distinct from o->>'vacancy_id' and not exists (
    select 1 from public.vacancies v where v.id = (n->>'vacancy_id')::uuid and v.owner_id in (select private.space(new.owner_id)))
  then raise exception 'vacancy not found' using errcode = '23503'; end if;
  return new;
end $$;
revoke all on function private.check_refs(), private.keep_owner() from public, anon, authenticated;
create trigger check_refs before insert or update on public.vacancies for each row execute function private.check_refs();
create trigger check_refs before insert or update on public.candidates for each row execute function private.check_refs();
create trigger check_refs before insert or update on public.commissions for each row execute function private.check_refs();
create trigger check_refs before insert or update on public.publications for each row execute function private.check_refs();

create index on public.vacancies (agency_id);
create index on public.candidates (vacancy_id);
create index on public.candidates (agency_id);
create index on public.commissions (agency_id);
create index on public.publications (vacancy_id);
