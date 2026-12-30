-- The invoice Assistant's Google consent has its own Vault entry. This function
-- never reads, copies or updates credentials belonging to the former AI app.
create function public.ek_invoice_google_token(p_refresh text default null) returns text
language plpgsql security definer set search_path='' as $$
declare
  secret_name constant text:='ek_invoice_google_refresh';
  stored_id uuid;
begin
  if p_refresh is null then
    return (select decrypted_secret from vault.decrypted_secrets where name=secret_name);
  end if;
  -- Preserve opaque tokens exactly. Do not repair whitespace or echo invalid
  -- credential values in error messages, logs or successful write responses.
  if pg_catalog.char_length(p_refresh)<4 or pg_catalog.char_length(p_refresh)>8192 or
    (p_refresh collate pg_catalog."C") ~ '[^!-~]'
  then
    raise exception 'Invalid Google refresh token.' using errcode='22023';
  end if;
  -- Serialize first creation and replacement; Vault also uniquely indexes names.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(secret_name));
  select id into stored_id from vault.secrets where name=secret_name for update;
  if stored_id is null then
    perform vault.create_secret(p_refresh,secret_name,'Invoice Assistant Gmail connection');
  else
    perform vault.update_secret(stored_id,p_refresh);
  end if;
  return 'saved';
end; $$;
revoke all on function public.ek_invoice_google_token(text) from public,anon,authenticated;
grant execute on function public.ek_invoice_google_token(text) to service_role;
