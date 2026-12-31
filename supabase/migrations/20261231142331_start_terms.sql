-- Умови агенції запам’ятовуються, коли кандидат починає працювати: пізніші зміни в агенції на нього не діють.
-- Щоб узяти поточні умови, досить записати terms = null.
alter table public.candidates add column terms jsonb;

create function private.agency_terms(p_agency uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('agency_id', id, 'commission_amount', commission_amount, 'commission_amount_max', commission_amount_max,
    'commission_type', commission_type, 'payout_condition', payout_condition, 'payout_day', payout_day, 'invoice_required', invoice_required)
  from public.agencies where id = p_agency and commission_amount is not null and payout_condition is not null
$$;

create function private.start_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ag uuid := coalesce(new.agency_id, (select v.agency_id from public.vacancies v where v.id = new.vacancy_id));
begin
  if new.status not in ('hired','left') or new.start_date is null or ag is null then new.terms = null;
  elsif new.terms is null or new.terms->>'agency_id' is distinct from ag::text then new.terms = private.agency_terms(ag); end if;
  return new;
end $$;
create trigger start_terms before insert or update on public.candidates for each row execute function private.start_terms();

-- Умови вписали вже після старту кандидата: запам’ятовуємо їх тоді
create function private.fill_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.candidates c set terms = null
  where c.terms is null and c.status in ('hired','left') and c.start_date is not null
    and (c.agency_id = new.id or c.agency_id is null and c.vacancy_id in (select v.id from public.vacancies v where v.agency_id = new.id));
  return null;
end $$;
create trigger fill_terms after update on public.agencies for each row execute function private.fill_terms();

revoke all on function private.agency_terms(uuid), private.start_terms(), private.fill_terms() from public, anon, authenticated;

update public.candidates set terms = null where status in ('hired','left');
