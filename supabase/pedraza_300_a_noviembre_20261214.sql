-- Aaron Pedraza (226 Baywood): the $300 cash received on Dec 3 was saved under December.
-- Moves it to November: adds $300 to November's payment and removes the December $300 record.
-- Safe to run once: it only acts while December still holds exactly that $300 partial payment.
with ob as (
  select id from obligations
  where direction = 'in' and party ilike '%pedraza%' and active is not false
),
dec as (
  select p.* from payments p join ob on ob.id = p.obligation_id
  where p.period = '2026-12-01' and p.amount_paid = 300 and p.status = 'partial'
),
nov_upd as (
  update payments n set
    amount_paid = n.amount_paid + 300,
    paid_on = '2026-12-03',
    method = coalesce(dec.method, n.method),
    status = case when n.amount_paid + 300 + 0.01 >= coalesce(n.amount_due, 0) then 'paid' else 'partial' end,
    notes = concat_ws(' · ', nullif(n.notes, ''), '+$300 2026-12-03 ' || coalesce(dec.method, 'Cash') || ' (moved from December)')
  from dec
  where n.obligation_id = dec.obligation_id and n.period = '2026-11-01'
  returning n.id
),
nov_ins as (
  insert into payments (org_id, obligation_id, period, due_date, amount_due, amount_paid, paid_on, method, status, notes)
  select dec.org_id, dec.obligation_id, '2026-11-01', '2026-11-03', o.amount, 300, '2026-12-03', dec.method,
         case when 300 + 0.01 >= o.amount then 'paid' else 'partial' end, '+$300 2026-12-03 (moved from December)'
  from dec join obligations o on o.id = dec.obligation_id
  where not exists (select 1 from nov_upd)
    and not exists (select 1 from payments x where x.obligation_id = dec.obligation_id and x.period = '2026-11-01')
  returning id
),
dec_del as (
  delete from payments d using dec
  where d.id = dec.id and (exists (select 1 from nov_upd) or exists (select 1 from nov_ins))
  returning d.id
)
select (select count(*) from ob) as rentas_pedraza,
       (select count(*) from dec) as pago_dic_encontrado,
       (select count(*) from nov_upd) + (select count(*) from nov_ins) as noviembre_actualizado,
       (select count(*) from dec_del) as diciembre_quitado;
