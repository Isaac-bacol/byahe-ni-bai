-- READ-ONLY. Backs up every record without the old passwords. Export the one-row result as a CSV.
-- It holds personal details. The text is encoded, NOT encrypted: anyone can decode it. Encrypt the file.
-- Encoding is also a safety step: anyone can edit the live tables, and this stops their text running as SQL on restore.
select translate(encode(convert_to(jsonb_build_object(
  'users', (select coalesce(jsonb_agg(to_jsonb(t) - 'password'), '[]') from public.users t),
  'vehicles', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.vehicles t),
  'fuel_stations', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.fuel_stations t),
  'fuel_price_history', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.fuel_price_history t),
  'fuel_purchases', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.fuel_purchases t),
  'allowances', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.allowances t),
  'trips', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.trips t)
)::text, 'UTF8'), 'base64'), E'\n', '') as backup;
