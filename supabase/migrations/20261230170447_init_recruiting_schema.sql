create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

create table public.agencies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  contact_person text, phone text, email text, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id)
);

create table public.vacancies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  agency_id uuid,
  title text not null,
  city text not null,
  rate_min numeric(10,2) check (rate_min >= 0),
  rate_max numeric(10,2) check (rate_max >= 0),
  rate_type text not null default 'netto' check (rate_type in ('netto','brutto')),
  schedule text,
  housing boolean not null default false,
  housing_details text,
  description text,
  status text not null default 'active' check (status in ('active','paused','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (rate_max >= rate_min),
  unique (owner_id, id),
  foreign key (owner_id, agency_id) references public.agencies(owner_id, id) on delete set null (agency_id)
);

create table public.candidates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vacancy_id uuid,
  agency_id uuid,
  full_name text not null,
  phone text, messenger text, city text,
  status text not null default 'new' check (status in ('new','contacted','ready','submitted','hired','rejected')),
  consent_at timestamptz,
  submitted_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, vacancy_id) references public.vacancies(owner_id, id) on delete set null (vacancy_id),
  foreign key (owner_id, agency_id) references public.agencies(owner_id, id) on delete set null (agency_id)
);

create table public.commissions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  candidate_id uuid,
  agency_id uuid,
  amount numeric(10,2) not null check (amount >= 0),
  currency text not null default 'PLN',
  status text not null default 'expected' check (status in ('expected','paid','cancelled')),
  due_date date,
  paid_at date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, candidate_id) references public.candidates(owner_id, id) on delete set null (candidate_id),
  foreign key (owner_id, agency_id) references public.agencies(owner_id, id) on delete set null (agency_id)
);

create table public.publications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vacancy_id uuid not null,
  group_name text not null,
  group_url text,
  post_text text,
  status text not null default 'planned' check (status in ('planned','published','skipped')),
  planned_at timestamptz,
  published_at timestamptz,
  post_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, vacancy_id) references public.vacancies(owner_id, id) on delete cascade
);

create index on public.vacancies (owner_id, agency_id);
create index on public.candidates (owner_id, vacancy_id);
create index on public.candidates (owner_id, agency_id);
create index on public.commissions (owner_id, candidate_id);
create index on public.commissions (owner_id, agency_id);
create index on public.publications (owner_id, vacancy_id);

do $$
declare t text;
begin
  foreach t in array array['agencies','vacancies','candidates','commissions','publications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;
