-- Копія перед великим видаленням. Застосунок її не бачить; через 30 днів стирається сама
create table private.backups (id bigint generated always as identity primary key, created_at timestamptz not null default now(), note text not null, data jsonb not null);
alter table private.backups enable row level security;
revoke all on private.backups from public, anon, authenticated;
select cron.schedule('backups-clean', '50 3 * * *', $$delete from private.backups where created_at < now() - interval '30 days'$$);
