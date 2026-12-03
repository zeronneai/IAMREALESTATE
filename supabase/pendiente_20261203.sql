-- Pending Dec 3 2026 (run once in Supabase > SQL Editor; safe to run again).
-- 1. Live transcript lines for calls the team answers.
create table if not exists call_lines (
  id bigserial primary key,
  call_id uuid not null references voice_calls(id) on delete cascade,
  seq int,
  track text,
  text text not null,
  at timestamptz default now()
);
create index if not exists call_lines_call on call_lines(call_id, seq);
alter table call_lines enable row level security;
-- 2. Exact time a payment came in online (Stripe), shown on the Cartera card.
alter table payments add column if not exists paid_at timestamptz;
select 'pendiente 3 dic ok' as status;
