-- Restrict only the unauthenticated API role. Workflows for signed-in
-- managers, operators, backend jobs and invitation validation stay intact.
do $restrict_anon$
declare
  target_tables constant regclass[] := array[
    'public.customer_sites'::regclass,
    'public.customers'::regclass,
    'public.job_events'::regclass,
    'public.job_manager_notes'::regclass,
    'public.job_photos'::regclass,
    'public.job_stops'::regclass,
    'public.jobs'::regclass,
    'public.settings'::regclass,
    'public.users'::regclass,
    'public.vehicles'::regclass,
    'public.work_types'::regclass
  ];
  target_functions constant regprocedure[] := array[
    'public.add_job_stops(uuid, jsonb, bigint)'::regprocedure,
    'public.complete_job_stop(uuid, text)'::regprocedure,
    'public.correct_job_stop(uuid, timestamp with time zone, timestamp with time zone, text)'::regprocedure,
    'public.get_cached_geocode(text)'::regprocedure,
    'public.remove_job_stop(uuid, uuid, bigint)'::regprocedure,
    'public.reorder_job_stops(uuid, uuid[], bigint)'::regprocedure,
    'public.save_geocode_result(text, text, double precision, double precision, uuid, uuid)'::regprocedure,
    'public.skip_job_stop(uuid, text)'::regprocedure,
    'public.start_job_stop(uuid)'::regprocedure,
    'public.update_job_route_endpoints(uuid, uuid, text, uuid, text, bigint)'::regprocedure,
    'public.update_job_stop_description(uuid, text, bigint)'::regprocedure
  ];
  rel regclass;
  fn regprocedure;
  before_acl jsonb;
  after_acl jsonb;
  check_acl constant text := $check$
    select jsonb_build_array(
      (select jsonb_agg(array[role_name, t::text, perm, has_table_privilege(role_name::name, t, perm)::text]
                        order by role_name, t::text, perm)
       from unnest($1::regclass[]) t
       cross join unnest(array['authenticated','service_role']) role_name
       cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','REFERENCES','TRIGGER','TRUNCATE']) perm),
      (select jsonb_agg(array[role_name, p::text, has_function_privilege(role_name::name, p, 'EXECUTE')::text]
                        order by role_name, p::text)
       from unnest($2::regprocedure[]) p
       cross join unnest(array['authenticated','service_role']) role_name),
      has_function_privilege('anon', 'public.validate_user_invite(text)', 'EXECUTE')
    )
  $check$;
begin
  perform set_config('lock_timeout','2s',true);
  execute check_acl into before_acl using target_tables,target_functions;
  foreach rel in array target_tables loop
    execute format('revoke all privileges on table %s from anon', rel);
    if has_table_privilege('anon', rel, 'SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRIGGER,TRUNCATE') then
      raise exception 'Unexpected inherited table grant on %', rel;
    end if;
  end loop;
  foreach fn in array target_functions loop
    execute format('revoke execute on function %s from anon', fn);
    if has_function_privilege('anon', fn, 'EXECUTE') then
      raise exception 'Unexpected inherited function grant on %', fn;
    end if;
  end loop;
  execute check_acl into after_acl using target_tables,target_functions;
  if before_acl is distinct from after_acl then
    raise exception 'Signed-in, service or invitation permissions would change';
  end if;
end
$restrict_anon$;
