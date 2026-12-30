// Kogu andmebaasiskeem repo migratsioonidest. Kolm osa, mida repos ei ole (ai_manager, job_invoice_delivery,
// job_rik_state) ning Supabase'i laiendused on siin minimaalse asendusega. Vt auditi leid „Andmebaasi ei saa repost taastada".
import {readFileSync,readdirSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist'
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto'
const dir=new URL('../supabase/migrations/',import.meta.url)
export async function createDatabase({until}={}){
 const db=new PGlite({extensions:{btree_gist,pgcrypto}})
 await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create role supabase_auth_admin nologin;
 create schema auth;create schema storage;create schema extensions;create schema ai_manager;
 create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',email_confirmed_at timestamptz,created_at timestamptz default now());
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select current_user::text$$;
 create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,owner uuid,owner_id text,metadata jsonb);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
 create function storage.filename(name text) returns text language sql immutable as $$select split_part(name,'/',-1)$$;
 grant usage on schema public,auth,storage,extensions to anon,authenticated,service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
 alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
 grant all on storage.objects,storage.buckets to authenticated,service_role;`)
 const skipped=[]
 for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort()){
  if(until&&file>=until)break
  try{await db.exec(readFileSync(new URL(file,dir),'utf8'))}
  catch(e){await db.exec('rollback').catch(()=>{});skipped.push({file,error:e.message})
   if(file==='20261119150000_dropbox_photo_archive.sql')await db.exec(`alter table public.job_photos add column dropbox_path text,add column dropbox_id text,add column dropbox_hash text,add column archived_at timestamptz,add column storage_removed_at timestamptz,add column archive_error text,add column archive_attempted_at timestamptz`)
   if(file==='20261215210000_invoice_delivery_failure.sql')await db.exec(`create table public.job_invoice_delivery(job_id uuid primary key references public.jobs(id),state text,method text,invoice_number text,sent_at timestamptz,remote_id bigint,sheet_id uuid,doc_id uuid,confirmed_by uuid,confirmed_at timestamptz,failure_stage text,failure_message text);
    create table public.job_rik_state(job_id uuid primary key references public.jobs(id),number text,amount bigint);
    do $$begin alter table public.job_invoice_delivery add constraint d_inv foreign key(job_id) references public.job_invoices(job_id);alter table public.job_rik_state add constraint r_inv foreign key(job_id) references public.job_invoices(job_id);end$$;
    alter table public.job_invoice_delivery enable row level security;alter table public.job_rik_state enable row level security;`)
  }
 }
 return {db,skipped}
}
