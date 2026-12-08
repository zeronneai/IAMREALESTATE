-- Fase 1 (8 dic 2026): phone lines with the right departments + check of the upcoming foreclosures.
-- Run it all in the Supabase SQL Editor. Only the last result shows: the foreclosure check.

-- 1) Phone lines (Settings, Phone lines). Robert's main line first: it is the default to text from.
--    Every line rings Robert's cell (915-259-7083) first; Ava answers if nobody picks up.
insert into settings (org_id, key, value)
select o.id, 'phoneLines', jsonb_build_object('lines', jsonb_build_array(
  jsonb_build_object('number', '+19152062916', 'label', 'Robert''s buyer line', 'ring', '+19152597083'),
  jsonb_build_object('number', '+19152680716', 'label', 'Buyers', 'ring', '+19152597083'),
  jsonb_build_object('number', '+19153362915', 'label', 'Acquisitions', 'ring', '+19152597083'),
  jsonb_build_object('number', '+19153483560', 'label', 'Rentals', 'ring', '+19152597083')
))
from orgs o where o.sms_number = '+19152062916'
on conflict (org_id, key) do update set value = excluded.value;

-- 2) Check of every upcoming foreclosure: researched or not, notice details, liens, back taxes and phones
--    (Robert's own numbers vs numbers found by research). Homes missing details get researched with the
--    "Research missing info" button in Foreclosures & Properties, or by themselves the next morning.
select
  p.address,
  f.sale_date as auction,
  case when p.research_at is null then 'NOT YET' else to_char(p.research_at, 'Mon DD') end as researched,
  coalesce(f.mortgagee, '') as lender,
  f.original_loan_amount as loan,
  f.est_loan_balance as balance,
  (select count(*) from liens l where l.parcel_id = p.id) as liens,
  (select coalesce(sum(t.amount_due), 0) from tax_bills t where t.parcel_id = p.id and t.delinquent) as back_taxes,
  (select count(*) from contacts c where c.parcel_id = p.id and c.kind = 'phone'
     and coalesce(c.provider, '') !~* '^(tracerfy|property-db|batch|skip|reiskip|datazapp|propstream|batchleads)') as phones_robert,
  (select count(*) from contacts c where c.parcel_id = p.id and c.kind = 'phone'
     and coalesce(c.provider, '') ~* '^(tracerfy|property-db|batch|skip|reiskip|datazapp|propstream|batchleads)') as phones_found,
  p.status
from foreclosures f
join parcels p on p.id = f.parcel_id
where f.sale_date >= current_date
  and exists (select 1 from contacts c where c.parcel_id = p.id and c.kind = 'phone'
              and coalesce(c.provider, '') !~* '^(tracerfy|property-db|batch|skip|reiskip|datazapp|propstream|batchleads)')
order by f.sale_date, p.address;
