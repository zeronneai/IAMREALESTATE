-- Documents per home (leases, deeds, insurance, receipts). Private: only the company's team can open them.
-- Run once in Supabase > SQL Editor. Safe to run again.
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

select 'home_docs ready' as result, count(*) as documents from home_docs;
