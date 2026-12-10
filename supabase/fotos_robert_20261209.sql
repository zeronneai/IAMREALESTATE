-- Fotos y financiamiento que mandó Robert el 9 de diciembre.
update inventory set listing = coalesce(listing,'{}'::jsonb) || jsonb_build_object(
  'photos', jsonb_build_array('https://iamrealestate.vercel.app/listings/terrington/01.jpg', 'https://iamrealestate.vercel.app/listings/terrington/02.jpg', 'https://iamrealestate.vercel.app/listings/terrington/03.jpg', 'https://iamrealestate.vercel.app/listings/terrington/04.jpg', 'https://iamrealestate.vercel.app/listings/terrington/05.jpg', 'https://iamrealestate.vercel.app/listings/terrington/06.jpg', 'https://iamrealestate.vercel.app/listings/terrington/07.jpg', 'https://iamrealestate.vercel.app/listings/terrington/08.jpg', 'https://iamrealestate.vercel.app/listings/terrington/09.jpg', 'https://iamrealestate.vercel.app/listings/terrington/10.jpg'), 'price', 350000, 'type', 'sale',
  'owner_finance', true, 'down', 50000, 'monthly', 2800,
  'terms_note', 'Financing available, no credit needed. Monthly payment includes taxes and insurance.')
where upper(address) like '12962 TERRINGTON%';

update inventory set listing = coalesce(listing,'{}'::jsonb) || jsonb_build_object(
  'photos', jsonb_build_array('https://iamrealestate.vercel.app/listings/paddlefoot/01.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/02.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/03.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/04.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/05.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/06.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/07.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/08.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/09.jpg', 'https://iamrealestate.vercel.app/listings/paddlefoot/10.jpg'), 'price', 230000, 'type', 'sale',
  'owner_finance', true, 'down', 10000, 'monthly', 2200,
  'terms_note', 'Get approved with $10k down. Financing available, no credit needed. Monthly payment includes taxes and insurance.')
where upper(address) like '8533 PADDLEFOOT%';

update inventory set listing = coalesce(listing,'{}'::jsonb) || jsonb_build_object(
  'photos', jsonb_build_array('https://iamrealestate.vercel.app/listings/dyer/01.jpg', 'https://iamrealestate.vercel.app/listings/dyer/02.jpg'), 'price', 358000, 'type', 'sale', 'beds', 0, 'baths', 0,
  'owner_finance', true, 'down', 10000, 'monthly', 4200,
  'desc_en', 'Commercial property on Dyer St: warehouse with roll-up doors and a fenced yard. Owner financing available.',
  'desc_es', 'Propiedad comercial sobre Dyer: bodega con cocheras y patio cercado. Financiamiento disponible.',
  'terms_note', 'Commercial property. $10k down financing. Monthly payment includes taxes and insurance.')
where upper(address) like '3515 DYER%';

select address, listing->>'price' price, listing->>'down' down, listing->>'monthly' monthly, jsonb_array_length(listing->'photos') fotos
from inventory where upper(address) similar to '(12962 TERRINGTON|8533 PADDLEFOOT|3515 DYER)%';
