-- Коли передзвонити кандидату: з цієї дати складається список «Сьогодні»
alter table public.candidates add column next_call date;
