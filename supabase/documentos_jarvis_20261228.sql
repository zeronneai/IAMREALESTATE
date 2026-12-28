-- Units, tenants with move out date, and documents per home or unit.
-- Includes home_docs_20261223.sql, so only this one is needed.
-- Run once in Supabase > SQL Editor. Safe to run again.
-- Last day of a tenant (or of a bill). Empty = still running.
alter table obligations add column if not exists end_date date;

create table if not exists home_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  inventory_id uuid not null references inventory(id) on delete cascade,
  name text not null,
  folder text not null default '',
  path text not null,
  mime text,
  size bigint,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
alter table home_docs add column if not exists unit text not null default '';
create index if not exists home_docs_inv_idx on home_docs(org_id, inventory_id);

alter table home_docs enable row level security;
drop policy if exists org_read on home_docs;
drop policy if exists org_write on home_docs;
create policy org_read on home_docs for select using (org_id = (select current_org()));
create policy org_write on home_docs for all
  using (org_id = (select current_org()) and (select is_finance_writer()))
  with check (org_id = (select current_org()) and (select is_finance_writer()));

-- Private bucket, 25 MB per file: PDF, images and Word.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('home-docs', 'home-docs', false, 26214400,
  array['application/pdf','image/jpeg','image/png','image/webp','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists home_docs_read on storage.objects;
create policy home_docs_read on storage.objects for select
  using (bucket_id = 'home-docs' and (storage.foldername(name))[1] = (select current_org())::text);
drop policy if exists home_docs_insert on storage.objects;
create policy home_docs_insert on storage.objects for insert
  with check (bucket_id = 'home-docs' and (storage.foldername(name))[1] = (select current_org())::text and (select is_finance_writer()));
drop policy if exists home_docs_delete on storage.objects;
create policy home_docs_delete on storage.objects for delete
  using (bucket_id = 'home-docs' and (storage.foldername(name))[1] = (select current_org())::text and (select is_finance_writer()));

notify pgrst, 'reload schema';

select 'units ready' as result, (select count(*) from information_schema.columns where table_name = 'obligations' and column_name = 'end_date') as end_date, (select count(*) from home_docs) as documents;


-- ===== Documents for Jarvis to read (uploaded in the portal or sent by email) =====
-- Each file waits here until someone checks what Jarvis read and saves it to its home.
create table if not exists doc_inbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default default_org() references orgs(id) on delete cascade,
  source text not null default 'upload' check (source in ('upload','email')),
  from_email text,
  subject text,
  body text,
  name text not null,
  path text,
  mime text,
  size bigint,
  status text not null default 'new' check (status in ('new','reading','ready','done','dismissed','failed')),
  data jsonb,
  result jsonb,
  error text,
  ext_id text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists doc_inbox_ext_idx on doc_inbox(ext_id) where ext_id is not null;
create index if not exists doc_inbox_org_idx on doc_inbox(org_id, created_at desc);
alter table doc_inbox enable row level security;
drop policy if exists org_read on doc_inbox;
drop policy if exists org_write on doc_inbox;
create policy org_read on doc_inbox for select using (org_id = (select current_org()));
create policy org_write on doc_inbox for all
  using (org_id = (select current_org()) and (select is_finance_writer()))
  with check (org_id = (select current_org()) and (select is_finance_writer()));

notify pgrst, 'reload schema';
select 'doc_inbox ready' as result, (select count(*) from doc_inbox) as waiting, (select count(*) from home_docs) as documents;
