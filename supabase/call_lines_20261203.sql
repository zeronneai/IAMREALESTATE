-- Live transcript lines for calls the team answers (one row per sentence, written by the server only).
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
select 'call_lines ok' as status;
