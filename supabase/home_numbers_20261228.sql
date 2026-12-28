-- Loan and wrap numbers of each home (format sent by the client). One row per home, private to the company.
-- Run once in Supabase > SQL Editor. Safe to run again.
create table if not exists home_numbers (
  inventory_id uuid primary key references inventory(id) on delete cascade,
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  owed numeric, monthly numeric, rate numeric, lender text, balloon_date date, balloon_amount numeric,
  wrap_balance numeric, wrap_payment numeric, wrap_rate numeric, buyer text, wrap_balloon_date date, wrap_balloon_amount numeric,
  pay_status text, cash_invested numeric, liens text, notes text,
  updated_at timestamptz not null default now()
);
create index if not exists home_numbers_org_idx on home_numbers(org_id);
alter table home_numbers enable row level security;
drop policy if exists org_read on home_numbers;
drop policy if exists org_write on home_numbers;
create policy org_read on home_numbers for select using (org_id = (select current_org()));
create policy org_write on home_numbers for all
  using (org_id = (select current_org()) and (select is_finance_writer()))
  with check (org_id = (select current_org()) and (select is_finance_writer())
    and exists (select 1 from inventory i where i.id = inventory_id and i.org_id = (select current_org())));
notify pgrst, 'reload schema';
select 'home_numbers ready' as result, count(*) as homes_with_numbers from home_numbers;
