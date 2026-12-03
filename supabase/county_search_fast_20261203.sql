-- County search, faster (Dec 3 2026). Broad searches over the whole county were timing out.
--  1. The owner type (person, company, trust, estate) is worked out once per home and stored, not on every search.
--  2. The filters are read once per search instead of once per home, so the ZIP, date and value indexes are used.
--  3. It counts up to 1,000 past the page you are on ("1,000+") instead of counting the whole county every time.
--  4. Signed-in searches may run up to 20 seconds (Supabase default is 8).
-- Run once in Supabase > SQL Editor (it can take a minute the first time). Safe to run again.
create extension if not exists pg_trgm;
create or replace function owners_text(o text[]) returns text language sql immutable as $$ select coalesce(array_to_string(o, ' '), '') $$;
create or replace function owner_kind(o text[]) returns text language sql immutable as $$
  select case
    when owners_text(o) ~* '\m(ESTATE|EST OF|HEIRS|DECEASED|DECD)\M' then 'estate'
    when owners_text(o) ~* '\m(TRUST|TRUSTEE|TRUSTEES|LIVING TR|REV TR)\M' then 'trust'
    when owners_text(o) ~* '\m(LLC|L L C|INC|CORP|CORPORATION|LTD|LP|COMPANY|HOLDINGS|PROPERTIES|INVESTMENTS|GROUP|PARTNERS|VENTURES)\M' then 'company'
    when owners_text(o) ~* '\m(CITY OF|COUNTY|STATE OF|ISD|CHURCH|AUTHORITY)\M' then 'public'
    else 'person' end $$;
alter table epcad_parcels add column if not exists owner_kind text generated always as (owner_kind(owners)) stored;
create index if not exists epcad_parcels_zip_idx on epcad_parcels(zip);
create index if not exists epcad_parcels_deed_idx on epcad_parcels(last_deed_date);
create index if not exists epcad_parcels_value_idx on epcad_parcels(market_value);
create index if not exists epcad_parcels_kind_idx on epcad_parcels(owner_kind);
create index if not exists epcad_parcels_owner_trgm on epcad_parcels using gin (owners_text(owners) gin_trgm_ops);

drop function if exists county_search(jsonb, int, int);
-- f: { zips: ["79936"], absentee, out_of_area, over65, homestead (true/false), years_owned, value_min, value_max,
--      built_before, built_after, sqft_min, owner (text), owner_type: company|trust|estate|person, homes_only, sort: deed|value|value_asc }
create function county_search(f jsonb default '{}', lim int default 100, off int default 0)
returns table (prop_id text, situs text, zip text, owners text[], mailing text, mailing_zip text, absentee boolean, homestead boolean, over65 boolean,
               exemptions text, year_built int, living_sqft int, land_sqft int, last_deed_date date, last_deed_type text, market_value numeric, legal text,
               total bigint, capped boolean)
language plpgsql stable security invoker set search_path = public as $$
declare
  v_zips text[] := case when jsonb_typeof(f->'zips') = 'array' and jsonb_array_length(f->'zips') > 0 then array(select jsonb_array_elements_text(f->'zips')) end;
  v_abs boolean := coalesce((f->>'absentee')::boolean, false);
  v_out boolean := coalesce((f->>'out_of_area')::boolean, false);
  v_o65 boolean := coalesce((f->>'over65')::boolean, false);
  v_hs boolean := (f->>'homestead')::boolean;
  v_deed date := case when f->>'years_owned' is not null then (current_date - make_interval(years => (f->>'years_owned')::int))::date end;
  v_vmin numeric := (f->>'value_min')::numeric;
  v_vmax numeric := (f->>'value_max')::numeric;
  v_bb int := (f->>'built_before')::int;
  v_ba int := (f->>'built_after')::int;
  v_sq int := (f->>'sqft_min')::int;
  v_homes boolean := coalesce((f->>'homes_only')::boolean, true);
  v_owner text := nullif(trim(coalesce(f->>'owner', '')), '');
  v_kind text := nullif(f->>'owner_type', '');
  v_sort text := coalesce(f->>'sort', 'deed');
  v_off int := greatest(off, 0);
  v_lim int := least(greatest(lim, 1), 500);
  v_cap int := least(greatest(off, 0) + greatest(lim, 1), 5000) + 1000;
begin
  return query
  with z as (
    select p.prop_id, p.situs, p.zip, p.owners, p.mailing, p.mailing_zip, p.absentee, p.homestead, p.over65, p.exemptions, p.year_built,
           p.living_sqft, p.land_sqft, p.last_deed_date, p.last_deed_type, p.market_value, p.legal
    from epcad_parcels p
    where p.situs is not null and p.situs <> ''
      and (v_zips is null or p.zip = any(v_zips))
      and (not v_abs or p.absentee)
      and (not v_out or (coalesce(p.mailing_zip, '') <> '' and p.mailing_zip !~ '^(798|799|885)'))
      and (not v_o65 or p.over65)
      and (v_hs is null or p.homestead = v_hs)
      and (v_deed is null or p.last_deed_date <= v_deed)
      and (v_vmin is null or p.market_value >= v_vmin)
      and (v_vmax is null or p.market_value <= v_vmax)
      and (v_bb is null or p.year_built <= v_bb)
      and (v_ba is null or p.year_built >= v_ba)
      and (v_sq is null or p.living_sqft >= v_sq)
      and (not v_homes or coalesce(p.living_sqft, 0) > 0)
      and (v_owner is null or owners_text(p.owners) ilike '%' || v_owner || '%')
      and (v_kind is null or p.owner_kind = v_kind)
    order by
      case when v_sort = 'value' then p.market_value end desc nulls last,
      case when v_sort = 'value_asc' then p.market_value end asc nulls last,
      p.last_deed_date asc nulls last, p.prop_id
    limit v_cap
  ), n as (
    select z.*, row_number() over (order by
      case when v_sort = 'value' then z.market_value end desc nulls last,
      case when v_sort = 'value_asc' then z.market_value end asc nulls last,
      z.last_deed_date asc nulls last, z.prop_id) as rn,
      count(*) over () as cnt
    from z
  )
  select n.prop_id, n.situs, n.zip, n.owners, n.mailing, n.mailing_zip, n.absentee, n.homestead, n.over65, n.exemptions, n.year_built,
         n.living_sqft, n.land_sqft, n.last_deed_date, n.last_deed_type, n.market_value, n.legal, n.cnt, n.cnt >= v_cap
  from n where n.rn > v_off order by n.rn limit v_lim;
end $$;
grant execute on function county_search(jsonb, int, int) to authenticated;
alter role authenticated set statement_timeout = '20s';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
select 'county_search ok' as status;
