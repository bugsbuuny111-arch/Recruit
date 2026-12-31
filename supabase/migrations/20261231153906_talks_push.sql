-- Розмови, які веде Muse, статистика постів і сповіщення на телефон.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

alter table public.publications
  add column comments_count int check (comments_count >= 0),
  add column reactions_count int check (reactions_count >= 0),
  add column feedback text,
  add column stats_at timestamptz,
  add constraint publications_post_url_check check (post_url ~* '^https?://');

-- Особисті, як пости: бачить лише власник
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  person_name text not null check (char_length(person_name) between 1 and 200),
  chat_url text check (chat_url ~* '^https?://'),
  vacancy_id uuid references public.vacancies(id) on delete set null,
  publication_id uuid references public.publications(id) on delete set null,
  candidate_id uuid references public.candidates(id) on delete set null,
  status text not null default 'new' check (status in ('new','talking','waiting','done','declined')),
  last_message text,
  summary text,
  last_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index conversations_chat on public.conversations (owner_id, chat_url);
create index on public.conversations (vacancy_id);
create index on public.conversations (publication_id);
create index on public.conversations (candidate_id);

-- Телефон, на який слати сповіщення. Адреса лише від відомих служб: на інші сервер нічого не шле
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000 and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  wants text[] not null default '{ready,comments,calls}' check (wants <@ '{ready,comments,calls}'),
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (owner_id);

-- Черга сповіщень і ключі відправника: лише для сервера
create table public.push_outbox (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('ready','comments','calls','test')),
  title text not null,
  body text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on public.push_outbox (owner_id);
create table public.push_keys (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null
);

do $$
declare t text;
begin
  foreach t in array array['conversations','push_subscriptions','push_outbox','push_keys'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['conversations','push_subscriptions'] loop
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t);
  end loop;
end $$;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete, update (wants) on public.push_subscriptions to authenticated;
create trigger set_updated_at before update on public.conversations for each row execute function public.set_updated_at();
create trigger keep_owner before update on public.conversations for each row execute function private.keep_owner();
create trigger check_refs before insert or update on public.conversations for each row execute function private.check_refs();

-- Людина готова говорити: створюємо кандидата й кличемо власника
create function private.talk_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if new.publication_id is not null and not exists (select 1 from public.publications p where p.id = new.publication_id and p.owner_id = new.owner_id)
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
create trigger talk_ready before insert or update on public.conversations for each row execute function private.talk_ready();

-- З кандидатом уже працюють: він більше не чекає
create function private.leave_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.tags = array_remove(new.tags, 'Чекає вас');
  update public.conversations set status = 'done' where candidate_id = new.id and status = 'waiting';
  return new;
end $$;
create trigger leave_new before update on public.candidates for each row when (old.status = 'new' and new.status <> 'new') execute function private.leave_new();

create function private.new_comments() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int := coalesce(new.comments_count, 0) - coalesce(old.comments_count, 0);
begin
  if n > 0 then insert into public.push_outbox (owner_id, kind, title, body) values (new.owner_id, 'comments', 'Нові коментарі: +' || n, new.group_name); end if;
  return null;
end $$;
create trigger new_comments after update of comments_count on public.publications for each row execute function private.new_comments();

-- Будить функцію notify. Вона лише розсилає чергу, тож ключ для виклику не потрібен
create function private.push_flush() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(url := 'https://ljnnatqrrtlrejrlwtsw.supabase.co/functions/v1/notify', body := '{}'::jsonb);
exception when others then raise warning 'push_flush: %', sqlerrm; -- сповіщення не має зривати збереження запису
end $$;
create function private.push_wake() returns trigger
language plpgsql security definer set search_path = '' as $$ begin perform private.push_flush(); return null; end $$;
create trigger push_wake after insert on public.push_outbox for each statement execute function private.push_wake();

-- Забирає чергу рівно один раз, навіть якщо функцію викликали двічі
create function public.push_claim() returns table (sub uuid, endpoint text, p256dh text, auth text, kind text, title text, body text)
language sql security definer set search_path = '' as $$
  with old as (delete from public.push_outbox where created_at < now() - interval '7 days'),
  c as (update public.push_outbox o set sent_at = now() where o.id in (select id from public.push_outbox where sent_at is null and created_at > now() - interval '1 day' order by id limit 100 for update skip locked) returning o.*)
  select s.id, s.endpoint, s.p256dh, s.auth, c.kind, c.title, c.body from c join public.push_subscriptions s on s.owner_id = c.owner_id and (c.kind = 'test' or c.kind = any (s.wants))
$$;
create function public.push_test() returns void
language sql security definer set search_path = '' as $$
  insert into public.push_outbox (owner_id, kind, title, body)
  select auth.uid(), 'test', 'Сповіщення працюють', 'Так виглядатиме повідомлення від Rekrutacja'
  where auth.uid() is not null and not exists (select 1 from public.push_outbox where owner_id = auth.uid() and kind = 'test' and created_at > now() - interval '10 seconds')
$$;

-- О 9:00 за Варшавою: скільки дзвінків на сьогодні та прострочених
create function private.push_calls() returns void
language sql security definer set search_path = '' as $$
  insert into public.push_outbox (owner_id, kind, title, body)
  select coalesce(assigned_to, owner_id), 'calls', 'Дзвінки на сьогодні: ' || count(*),
    case when count(*) filter (where next_call < d.day) > 0 then 'З них прострочено: ' || count(*) filter (where next_call < d.day) else 'Список у розділі «Сьогодні»' end
  from public.candidates, (select (now() at time zone 'Europe/Warsaw')::date as day) d
  where next_call <= d.day and status <> 'rejected' group by 1
$$;
revoke all on function private.talk_ready(), private.leave_new(), private.new_comments(), private.push_flush(), private.push_wake(), private.push_calls(), public.push_claim(), public.push_test() from public, anon, authenticated;
grant execute on function public.push_claim() to service_role;
grant execute on function public.push_test() to authenticated;

select cron.schedule('push-calls', '0 7,8 * * *', $$select private.push_calls() where extract(hour from now() at time zone 'Europe/Warsaw') = 9$$);
select cron.schedule('push-retry', '*/15 * * * *', $$select private.push_flush() where exists (select 1 from public.push_outbox where sent_at is null and created_at > now() - interval '1 day')$$);
