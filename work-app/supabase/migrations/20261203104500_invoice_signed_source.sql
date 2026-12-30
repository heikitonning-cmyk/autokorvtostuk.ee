-- Default new/unissued invoices to the signed total without changing manually agreed amounts.
create or replace function private.invoice_signed_total() returns trigger
language plpgsql set search_path='' as $$
declare total bigint;
begin
 if not new.amount_override and (tg_op='INSERT' or old.status='draft') then
   select (snapshot->>'total')::bigint into total from public.job_delivery_sheets where job_id=new.job_id;
   if total is not null then new.amount_cents:=total; end if;
 end if;
 return new;
end $$;
revoke all on function private.invoice_signed_total() from public,anon,authenticated;
create trigger zz_invoice_signed_total before insert or update on public.job_invoices for each row execute function private.invoice_signed_total();

create or replace function private.sync_signed_invoice_draft() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.job_invoices set amount_cents=(new.snapshot->>'total')::bigint
 where job_id=new.job_id and status='draft' and not amount_override
 and amount_cents is distinct from (new.snapshot->>'total')::bigint;
 return new;
end $$;
revoke all on function private.sync_signed_invoice_draft() from public,anon,authenticated;
create trigger sync_signed_invoice_draft after insert on public.job_delivery_sheets for each row execute function private.sync_signed_invoice_draft();
