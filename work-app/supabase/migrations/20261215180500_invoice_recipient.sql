alter table public.job_invoices
  add column if not exists recipient_sheet text,
  add column if not exists recipient_email text,
  add column if not exists recipient_code text;
