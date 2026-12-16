alter table public.job_delivery_sheets drop constraint job_delivery_sheets_signature_check;
alter table public.job_delivery_sheets add constraint job_delivery_sheets_signature_check check (
 jsonb_typeof(signature)='array' and octet_length(signature::text)<250000 and
 ((jsonb_array_length(signature) between 1 and 100 and coalesce(snapshot->'input'->>'withoutSignature','false')='false')
 or (signature='[]'::jsonb and coalesce(snapshot->'input'->>'withoutSignature','false')='true' and coalesce(snapshot->'input'->>'signer','missing')=''))
);