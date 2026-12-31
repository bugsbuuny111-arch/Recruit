-- Умови комісії агенцій, дата старту кандидата й частини автоматичних виплат.
-- Лише нові колонки: наявні дані не змінюються, права й RLS таблиць діють і на них.
alter table public.agencies
  add column commission_amount numeric(10,2) check (commission_amount >= 0),
  add column commission_amount_max numeric(10,2),
  add column commission_type text not null default 'netto' check (commission_type in ('netto','gross')),
  add column payout_condition text check (payout_condition in ('14d','30d','split_14_30','hourly')),
  add column payout_day smallint check (payout_day between 1 and 31),
  add column invoice_required boolean not null default false,
  add column contact_name text,
  add column contact_link text check (contact_link ~* '^(https?|viber|tg)://'),
  add column is_active boolean not null default true,
  add constraint agencies_commission_range check (commission_amount_max is null or (commission_amount is not null and commission_amount_max >= commission_amount));

-- Контакт переходить у нове поле, стара колонка лишається як була
update public.agencies set contact_name = contact_person where contact_person is not null;

alter table public.candidates add column start_date date;

-- Яку саме виплату відмічено: порожньо в комісіях, доданих вручну
alter table public.commissions add column part text check (part in ('14d','30d','split_14','split_30'));
create unique index commissions_candidate_part on public.commissions (candidate_id, part) where part is not null;
