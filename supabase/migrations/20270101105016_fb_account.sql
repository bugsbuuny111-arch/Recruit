-- Картка свого акаунта Facebook: заповнюється вручну, видно лише власнику. Паролів тут немає і не має бути.
create table public.fb_accounts (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  url text check (char_length(url) <= 500 and url ~* '^https://([a-z0-9-]+\.)*(facebook|fb)\.com(/|$)'),
  friends integer check (friends between 0 and 1000000),
  group_count integer check (group_count between 0 and 100000),
  note text check (char_length(note) <= 2000),
  updated_at timestamptz not null default now()
);
create trigger fb_updated before update on public.fb_accounts for each row execute function public.set_updated_at();
alter table public.fb_accounts enable row level security;
create policy own on public.fb_accounts for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.fb_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.fb_accounts to authenticated;
grant all on public.fb_accounts to service_role;
