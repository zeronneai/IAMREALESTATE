-- Cartera (Inventory + Finance together): tenant phone for payment reminders, and a switch per item.
-- Safe to run again.
alter table obligations add column if not exists party_phone text;
alter table obligations add column if not exists remind boolean not null default true;
-- Reminder log so a tenant gets at most one reminder per step per period.
create table if not exists pay_reminders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  obligation_id uuid not null references obligations(id) on delete cascade,
  period date not null,
  step text not null,            -- before, due, late
  sent_at timestamptz not null default now(),
  unique (obligation_id, period, step)
);
alter table pay_reminders enable row level security;
drop policy if exists org_read on pay_reminders;
create policy org_read on pay_reminders for select using (org_id = (select current_org()));
-- Rehab: itemized repairs per home (notes, cost estimate, actual, status).
create table if not exists rehab_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  inventory_id uuid not null references inventory(id) on delete cascade,
  area text,                     -- Kitchen, Roof, Bath 1...
  item text not null,
  vendor text,
  estimate numeric,
  actual numeric,
  status text not null default 'todo' check (status in ('todo','doing','done')),
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists rehab_items_inv_idx on rehab_items(inventory_id);
alter table rehab_items enable row level security;
drop policy if exists org_read on rehab_items;
create policy org_read on rehab_items for select using (org_id = (select current_org()));
drop policy if exists org_write on rehab_items;
create policy org_write on rehab_items for all
  using (org_id = (select current_org()) and (select is_team_writer()))
  with check (org_id = (select current_org()) and (select is_team_writer()));
-- Web push: one row per phone or computer that turned on notifications.
create table if not exists push_subs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  kinds text[] not null default '{texts,leads,payments,jarvis}',
  created_at timestamptz not null default now()
);
alter table push_subs enable row level security;
drop policy if exists own_subs on push_subs;
create policy own_subs on push_subs for all using (user_id = auth.uid()) with check (user_id = auth.uid() and org_id = (select current_org()));
notify pgrst, 'reload schema';
-- Server-only secrets (push notification keys are created here by the server the first time). No policies: only the server reads it.
create table if not exists app_secrets (
  key text primary key,
  value jsonb not null,
  created_at timestamptz not null default now()
);
alter table app_secrets enable row level security;
notify pgrst, 'reload schema';
