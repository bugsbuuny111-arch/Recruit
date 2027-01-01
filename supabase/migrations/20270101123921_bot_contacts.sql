-- «Зв’язатися з рекрутером» у боті: лише пошта й номер із карток каналів команди, якій належить бот. Нотаток не віддаємо
create function public.bot_contacts() returns table (mail text, phone text)
language sql stable security definer set search_path = '' as $$
  select (select btrim(h.contact) from public.channels h where h.kind = 'mail' and h.owner_id in (select private.space(b.owner_id)) and btrim(h.contact) <> '' order by h.updated_at desc limit 1),
         (select btrim(h.contact) from public.channels h where h.kind = 'viber' and h.owner_id in (select private.space(b.owner_id)) and btrim(h.contact) <> '' order by h.updated_at desc limit 1)
  from public.bot_config b where b.enabled
$$;
revoke all on function public.bot_contacts() from public, anon, authenticated;
grant execute on function public.bot_contacts() to service_role;
