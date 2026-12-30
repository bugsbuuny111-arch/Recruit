-- Ключі для Muse: у базі лише SHA-256, сам ключ створюється на телефоні й показується один раз.
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default 'Muse' check (char_length(name) between 1 and 40),
  prefix text not null check (prefix ~ '^rk_[0-9a-f]{6}$'),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index on public.api_keys (owner_id);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
grant select (id, owner_id, name, prefix, created_at, last_used_at) on public.api_keys to authenticated;
grant insert (name, prefix, key_hash) on public.api_keys to authenticated;
grant delete on public.api_keys to authenticated;
grant all on public.api_keys, public.agencies, public.vacancies, public.candidates, public.commissions, public.publications to service_role;
create policy own_select on public.api_keys for select to authenticated using ((select auth.uid()) = owner_id);
create policy own_insert on public.api_keys for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy own_delete on public.api_keys for delete to authenticated using ((select auth.uid()) = owner_id);
