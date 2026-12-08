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

select 'pay_adjustments ready' as result, count(*) as rows from pay_adjustments;
