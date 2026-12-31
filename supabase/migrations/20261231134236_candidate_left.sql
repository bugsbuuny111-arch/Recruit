-- Статус «Звільнився» й останній робочий день: зароблені частини комісії лишаються, решта не нараховується
alter table public.candidates drop constraint candidates_status_check,
  add constraint candidates_status_check check (status in ('new','contacted','ready','submitted','hired','left','rejected')),
  add column end_date date,
  add constraint candidates_dates_check check (end_date >= start_date);
