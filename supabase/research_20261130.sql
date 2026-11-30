-- I AM Real Estate · Automatic property research (property database). Nov 30, 2026. Safe to run again.
-- Every foreclosure is looked up by itself: mortgages, liens, judgments, back taxes, the foreclosure notice
-- (lender, trustee, auction) and the owner's phones. The raw answer is kept so the team can see the source.
alter table parcels add column if not exists research jsonb;
alter table parcels add column if not exists research_at timestamptz;
create index if not exists parcels_research_at_idx on parcels(research_at);

select 'research_20261130 OK' as status,
  (select count(*) from information_schema.columns where table_name = 'parcels' and column_name in ('research', 'research_at')) as columns_ok;
