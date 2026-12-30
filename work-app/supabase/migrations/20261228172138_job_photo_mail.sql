-- Only explicit manager-requested photo emails. Durable deduplication and outcome record.
create table public.job_photo_mail (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null,
 actor_id uuid not null,
 recipient text not null,
 photo_ids uuid[] not null,
 state text not null check (state in ('sending','sent','failed','unknown')),
 gmail_message_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(job_id,recipient,photo_ids)
);
alter table public.job_photo_mail enable row level security;
revoke all on public.job_photo_mail from public,anon,authenticated;
grant select,insert,update on public.job_photo_mail to service_role;

create function public.claim_job_photo_mail(p_actor uuid,p_job uuid,p_photo_ids uuid[],p_recipient text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j record; photos uuid[]; claimed uuid; current_state text; mail_to text;
begin
 if not exists(select 1 from public.users where id=p_actor and active and role='manager') then
  raise exception 'Manager required' using errcode='42501';
 end if;
 mail_to:=lower(btrim(p_recipient));
 if mail_to is null or length(mail_to)>254 or mail_to !~ '^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
 or p_photo_ids is null or cardinality(p_photo_ids)<1 or cardinality(p_photo_ids)>10 then
  raise exception 'Invalid photo selection or recipient' using errcode='22023';
 end if;
 select id,address into j from public.jobs where id=p_job for share;
 if not found then return jsonb_build_object('state','invalid'); end if;
 select array_agg(p.id order by p.id) into photos from
  (select id from public.job_photos where job_id=p_job and id=any(p_photo_ids) for share) p;
 if photos is null or cardinality(photos)<>cardinality(p_photo_ids) then
  return jsonb_build_object('state','invalid');
 end if;
 insert into public.job_photo_mail(job_id,actor_id,recipient,photo_ids,state)
 values(p_job,p_actor,mail_to,photos,'sending')
 on conflict(job_id,recipient,photo_ids) do update set state='sending',updated_at=now(),actor_id=p_actor
 where job_photo_mail.state='failed' returning id into claimed;
 if claimed is null then
  select m.state into current_state from public.job_photo_mail m where m.job_id=p_job and m.recipient=mail_to and m.photo_ids=photos;
  return jsonb_build_object('state',case when current_state='sent' then 'already' else 'unknown' end);
 end if;
 return jsonb_build_object('state','claimed','id',claimed,'job_id',p_job,'address',j.address,'recipient',mail_to,'photo_ids',photos);
end $$;
revoke all on function public.claim_job_photo_mail(uuid,uuid,uuid[],text) from public,anon,authenticated;
grant execute on function public.claim_job_photo_mail(uuid,uuid,uuid[],text) to service_role;

create function public.finish_job_photo_mail(p_id uuid,p_state text,p_message_id text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_state not in ('sent','failed','unknown') or
 (p_state='sent' and (p_message_id is null or p_message_id !~ '^[A-Za-z0-9_-]{1,160}$')) or
 (p_state<>'sent' and p_message_id is not null) then
  raise exception 'Invalid photo mail result' using errcode='22023';
 end if;
 update public.job_photo_mail set state=p_state,gmail_message_id=p_message_id,updated_at=now() where id=p_id and state='sending';
 return found;
end $$;
revoke all on function public.finish_job_photo_mail(uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_job_photo_mail(uuid,text,text) to service_role;
