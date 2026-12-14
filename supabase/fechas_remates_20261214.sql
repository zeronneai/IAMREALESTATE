-- Revisión de fechas de remate (14 dic 2026). Solo lee, no cambia nada.
-- Por cada remate próximo muestra: la fecha que tenemos, la fecha que trae la base de datos de propiedades,
-- la fecha de registro del aviso y la regla de Texas (el aviso se publica al menos 21 días antes del remate,
-- y el remate es el primer martes del mes). Pega aquí el resultado completo.
with fc as (
  select f.id, p.address, f.sale_date, f.filing_date, f.mortgagee, f.source_url,
    (select min(left(trim(both '"' from v::text), 10)::date) from jsonb_path_query(coalesce(p.research, '{}'::jsonb), 'strict $.**.auctionDate') v
       where v::text ~ '^"?\d{4}-\d{2}-\d{2}') as db_auction,
    (select max(left(trim(both '"' from v::text), 10)::date) from jsonb_path_query(coalesce(p.research, '{}'::jsonb), 'strict $.**.recordingDate') v
       where v::text ~ '^"?\d{4}-\d{2}-\d{2}') as db_recorded,
    substring(p.notes from 'auction (\d{4}-\d{2}-\d{2})') as note_auction
  from foreclosures f join parcels p on p.id = f.parcel_id
  where f.sale_date >= current_date
)
select * from (
select address,
  sale_date as fecha_actual,
  coalesce(db_auction, note_auction::date) as fecha_base_datos,
  coalesce(filing_date, db_recorded) as aviso_registrado,
  case
    when coalesce(db_auction, note_auction::date) is not null and coalesce(db_auction, note_auction::date) <> sale_date then 'CAMBIAR a ' || coalesce(db_auction, note_auction::date)
    when coalesce(filing_date, db_recorded) is not null and coalesce(filing_date, db_recorded) > sale_date - 21 then 'NO PUEDE SER ' || sale_date || ' (aviso muy tarde), seria el siguiente mes'
    when coalesce(filing_date, db_recorded) is null and coalesce(db_auction, note_auction::date) is null then 'SIN DATOS, revisar aviso'
    else 'OK'
  end as revision,
  coalesce(mortgagee, '') as lender
from fc
) r
order by (revision <> 'OK') desc, fecha_actual, address;
