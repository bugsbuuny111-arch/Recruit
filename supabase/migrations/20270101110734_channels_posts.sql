-- Картки каналів (робоча пошта, Viber): заповнюються вручну, спільні для команди. Паролів тут немає і не має бути.
create table public.channels (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('mail','viber')),
  name text check (char_length(name) <= 100),
  contact text check (char_length(contact) <= 200),
  url text check (char_length(url) <= 500 and url ~* '^https://([a-z0-9-]+\.)*viber\.com/'),
  members integer check (members between 0 and 1000000),
  note text check (char_length(note) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (owner_id, kind)
);
alter table public.channels enable row level security;
create policy team_select on public.channels for select to authenticated using (owner_id in (select private.space((select auth.uid()))));
create policy own_insert on public.channels for insert to authenticated with check (owner_id = (select auth.uid()));
create policy team_update on public.channels for update to authenticated using (owner_id in (select private.space((select auth.uid())))) with check (owner_id in (select private.space((select auth.uid()))));
create policy team_delete on public.channels for delete to authenticated using (owner_id in (select private.space((select auth.uid()))));
revoke all on public.channels from public, anon, authenticated;
grant select, insert, update, delete on public.channels to authenticated;
grant all on public.channels to service_role;
create trigger set_updated_at before update on public.channels for each row execute function public.set_updated_at();
create trigger keep_owner before update on public.channels for each row execute function private.keep_owner();

-- Статус поста в групі з датою: на модерації, опубліковано, відхилено
alter table public.publications drop constraint publications_status_check,
  add constraint publications_status_check check (status in ('planned','moderation','published','rejected','skipped')),
  add column status_at timestamptz;
update public.publications set status_at = coalesce(published_at, updated_at);

-- Дата статусу ставиться сама, але її можна передати (наприклад, зі старого звіту). Для опублікованих дорівнює published_at
create function private.post_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare fresh boolean := tg_op = 'INSERT' or new.status is distinct from old.status;
  given_s boolean := new.status_at is not null and (tg_op = 'INSERT' or new.status_at is distinct from old.status_at);
  given_p boolean := new.published_at is not null and (tg_op = 'INSERT' or new.published_at is distinct from old.published_at);
begin
  if new.status = 'published' and given_p then new.status_at = new.published_at;
  elsif fresh and not given_s then new.status_at = now();
  end if;
  if new.status_at is null then new.status_at = coalesce(old.status_at, now()); end if;
  new.published_at = case when new.status = 'published' then new.status_at end;
  return new;
end $$;
revoke all on function private.post_status() from public, anon, authenticated;
create trigger post_status before insert or update on public.publications for each row execute function private.post_status();
