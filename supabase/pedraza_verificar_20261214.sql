-- Check Aaron Pedraza's November and December after the move.
select o.party, p.period, p.amount_due, p.amount_paid, p.status, p.paid_on, p.method, p.notes
from payments p join obligations o on o.id = p.obligation_id
where o.party ilike '%pedraza%' and p.period >= '2026-10-01'
order by p.period;
