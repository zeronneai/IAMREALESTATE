-- TODO LO NUEVO (8 dic 2026). Correr completo en Supabase, SQL Editor. Solo se ve el último resultado: la revisión de remates.

-- Fase 2 (8 dic 2026): adjustments on single months of a rent or payment (Cartera, "Adjust" / "Add charge").
-- Change one month's amount due, add late fees, eviction fees or other charges, apply credits, discounts or
-- waive fees, each with a reason. The recurring amount and the other months never change.
create table if not exists pay_adjustments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  obligation_id uuid not null references obligations(id) on delete cascade,
  period date not null,                                   -- first day of the month it applies to
  kind text not null check (kind in ('set','late_fee','eviction_fee','charge','credit','discount','waive')),
  amount numeric not null default 0,                      -- always positive; credits/discounts/waivers subtract
  reason text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists pay_adjustments_ob_idx on pay_adjustments(obligation_id, period);
create index if not exists pay_adjustments_org_idx on pay_adjustments(org_id, period);

alter table pay_adjustments enable row level security;
drop policy if exists org_read on pay_adjustments;
drop policy if exists org_write on pay_adjustments;
create policy org_read on pay_adjustments for select using (org_id = (select current_org()));
create policy org_write on pay_adjustments for all
  using (org_id = (select current_org()) and (select is_finance_writer()))
  with check (org_id = (select current_org()) and (select is_finance_writer()));

notify pgrst, 'reload schema';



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
