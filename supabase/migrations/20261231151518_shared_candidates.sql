-- Кандидати спільні для команди: обоє читають і редагують, видаляє лише автор.
-- assigned_to — хто веде кандидата; порожньо означає автора запису. tags — мітки.
-- paid_parts — які частини комісії вже відмічено (ким завгодно з команди): самі комісії лишаються особистими.
alter table public.candidates
  add column assigned_to uuid references auth.users(id) on delete set null,
  add column tags text[] not null default '{}' check (cardinality(tags) <= 12 and char_length(array_to_string(tags, '')) <= 400),
  add column paid_parts text[] not null default '{}';
create index on public.candidates (assigned_to);

drop policy owner_all on public.candidates;
create policy team_select on public.candidates for select to authenticated using (owner_id in (select private.space((select auth.uid()))));
create policy own_insert on public.candidates for insert to authenticated with check (owner_id = (select auth.uid()));
create policy team_update on public.candidates for update to authenticated using (owner_id in (select private.space((select auth.uid())))) with check (owner_id in (select private.space((select auth.uid()))));
create policy own_delete on public.candidates for delete to authenticated using (owner_id = (select auth.uid()));
create trigger keep_owner before update on public.candidates for each row execute function private.keep_owner();

-- Комісію записує той, хто веде кандидата, навіть якщо картку створив партнер
alter table public.commissions drop constraint commissions_owner_id_candidate_id_fkey,
  add constraint commissions_candidate_id_fkey foreign key (candidate_id) references public.candidates(id) on delete set null;
create index on public.commissions (candidate_id);

create or replace function private.check_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
begin
  if n->>'agency_id' is not null and n->>'agency_id' is distinct from o->>'agency_id' and not exists (
    select 1 from public.agencies a where a.id = (n->>'agency_id')::uuid and a.owner_id in (select private.space(new.owner_id)))
  then raise exception 'agency not found' using errcode = '23503'; end if;
  if n->>'vacancy_id' is not null and n->>'vacancy_id' is distinct from o->>'vacancy_id' and not exists (
    select 1 from public.vacancies v where v.id = (n->>'vacancy_id')::uuid and v.owner_id in (select private.space(new.owner_id)))
  then raise exception 'vacancy not found' using errcode = '23503'; end if;
  if n->>'candidate_id' is not null and n->>'candidate_id' is distinct from o->>'candidate_id' and not exists (
    select 1 from public.candidates c where c.id = (n->>'candidate_id')::uuid and c.owner_id in (select private.space(new.owner_id)))
  then raise exception 'candidate not found' using errcode = '23503'; end if;
  if n->>'assigned_to' is not null and n->>'assigned_to' is distinct from o->>'assigned_to' and not exists (
    select 1 from private.space(new.owner_id) s where s = (n->>'assigned_to')::uuid)
  then raise exception 'member not found' using errcode = '23503'; end if;
  return new;
end $$;

-- Завжди рахується з комісій, вписати вручну не можна
create function private.paid_parts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.paid_parts = array(select distinct coalesce(m.part, 'manual') from public.commissions m where m.candidate_id = new.id order by 1);
  return new;
end $$;
create trigger paid_parts before insert or update on public.candidates for each row execute function private.paid_parts();

create function private.touch_candidate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then update public.candidates set paid_parts = '{}' where id = old.candidate_id; end if;
  if tg_op <> 'DELETE' then update public.candidates set paid_parts = '{}' where id = new.candidate_id; end if;
  return null;
end $$;
create trigger touch_candidate after insert or delete or update of candidate_id, part on public.commissions for each row execute function private.touch_candidate();
revoke all on function private.paid_parts(), private.touch_candidate() from public, anon, authenticated;

update public.candidates set paid_parts = '{}' where id in (select candidate_id from public.commissions);
