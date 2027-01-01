-- Усе спільне для команди: пости, розмови, комісії й картка Facebook. Ключі Muse і підписки телефонів лишаються особистими.
-- Пости, розмови й комісії видаляє будь-хто з команди (так скасовують помилкову виплату); вакансії, агенції, кандидатів — лише автор.
do $$
declare t text;
begin
  foreach t in array array['publications','conversations','commissions','fb_accounts'] loop
    execute format('drop policy %I on public.%I', case when t = 'fb_accounts' then 'own' else 'owner_all' end, t);
    execute format('create policy team_select on public.%I for select to authenticated using (owner_id in (select private.space((select auth.uid()))))', t);
    execute format('create policy own_insert on public.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t);
    execute format('create policy team_update on public.%I for update to authenticated using (owner_id in (select private.space((select auth.uid())))) with check (owner_id in (select private.space((select auth.uid()))))', t);
    execute format('create policy team_delete on public.%I for delete to authenticated using (owner_id in (select private.space((select auth.uid()))))', t);
    if t <> 'conversations' then execute format('create trigger keep_owner before update on public.%I for each row execute function private.keep_owner()', t); end if;
  end loop;
end $$;

-- Розмову можна прив’язати й до поста партнера
create or replace function private.talk_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if new.publication_id is not null and not exists (select 1 from public.publications p where p.id = new.publication_id and p.owner_id in (select private.space(new.owner_id)))
  then raise exception 'publication not found' using errcode = '23503'; end if;
  if tg_op = 'UPDATE' and new.last_message is distinct from old.last_message then new.last_at = now(); end if;
  if new.status = 'waiting' and (tg_op = 'INSERT' or old.status <> 'waiting') then
    if new.candidate_id is null then
      insert into public.candidates (owner_id, full_name, messenger, vacancy_id, tags, notes)
      values (new.owner_id, new.person_name, new.chat_url, new.vacancy_id, '{"Чекає вас"}', new.summary) returning id into new.candidate_id;
    else
      update public.candidates set tags = array_append(array_remove(tags, 'Чекає вас'), 'Чекає вас') where id = new.candidate_id and status = 'new' and cardinality(tags) < 12;
    end if;
    select title || ', ' || city into v from public.vacancies where id = new.vacancy_id;
    insert into public.push_outbox (owner_id, kind, title, body)
    values (new.owner_id, 'ready', 'Чекає вас: ' || split_part(btrim(new.person_name), ' ', 1), coalesce(v, 'Кандидат готовий говорити'));
  end if;
  return new;
end $$;

-- Сповіщення отримують телефони всієї команди, пробне — лише той, хто натиснув
create or replace function public.push_claim() returns table (sub uuid, endpoint text, p256dh text, auth text, kind text, title text, body text)
language sql security definer set search_path = '' as $$
  with old as (delete from public.push_outbox where created_at < now() - interval '7 days'),
  c as (update public.push_outbox o set sent_at = now() where o.id in (select id from public.push_outbox where sent_at is null and created_at > now() - interval '1 day' order by id limit 100 for update skip locked) returning o.*)
  select s.id, s.endpoint, s.p256dh, s.auth, c.kind, c.title, c.body from c join public.push_subscriptions s
    on case when c.kind = 'test' then s.owner_id = c.owner_id else s.owner_id in (select private.space(c.owner_id)) and c.kind = any (s.wants) end
$$;

-- Дзвінки рахуємо разом на команду: одне сповіщення, а не по одному на кожного
create or replace function private.push_calls() returns void
language sql security definer set search_path = '' as $$
  insert into public.push_outbox (owner_id, kind, title, body)
  select (select min(s::text)::uuid from private.space(owner_id) s), 'calls', 'Дзвінки на сьогодні: ' || count(*),
    case when count(*) filter (where next_call < d.day) > 0 then 'З них прострочено: ' || count(*) filter (where next_call < d.day) else 'Список у розділі «Сьогодні»' end
  from public.candidates, (select (now() at time zone 'Europe/Warsaw')::date as day) d
  where next_call <= d.day and status <> 'rejected' group by 1
$$;
