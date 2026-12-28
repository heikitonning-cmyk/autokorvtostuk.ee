-- Transpordi topeltarvestuse vältimine.
-- Kodulehe hinnakiri: Tallinnas 1 h sõitu VÕI väljaspool Tallinna km järgi, mitte mõlemat.
-- Kui objektil on km > 0, ei arvestata sõiduaega. Toodangus ei ole ühtegi tööd, kus mõlemad on täidetud
-- (kontrollitud 28.12.2026), seega olemasolevate tööde summad ei muutu.
CREATE OR REPLACE FUNCTION private.customer_price(p jsonb, p_start time without time zone, p_end time without time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  k text; n numeric; duration numeric; minutes numeric;
  lift numeric; driver numeric; operator_work numeric; helper numeric; drive numeric; distance numeric;
  base numeric; calculated numeric; total numeric;
  mode text; r jsonb; row_sum numeric:=0; extra_sum numeric:=0; qty numeric; rate numeric; amount numeric;
begin
  if p ? 'non_billable' and jsonb_typeof(p->'non_billable') is distinct from 'boolean' then raise exception 'Kontrolli tühisõidu valikut.' using errcode='23514'; end if;
  if p->'non_billable'='true'::jsonb then return jsonb_build_object('actualMinutes',null,'minutes',null,'lift',0,'driver',0,'operator',0,'helper',0,'drive',0,'distance',0,'minimumTopUp',0,'calculated',0,'total',0); end if;
  if jsonb_typeof(p) is distinct from 'object' or p->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p->'lift_enabled') is distinct from 'boolean' or jsonb_typeof(p->'operator_work') is distinct from 'boolean' then
    raise exception 'Kontrolli objekti hinnastamist.' using errcode='23514';
  end if;
  foreach k in array array['lift_rate','driver_rate','operator_rate','helper_rate','drive_rate','km_rate','minimum','helper_count','drive_minutes','km','adjustment'] loop
    if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'Hinnast puudub korrektne väli: %',k using errcode='23514'; end if;
    n:=(p->>k)::numeric;
    if (k<>'adjustment' and n<0) or (k<>'km' and n<>trunc(n)) or
      (k in ('lift_rate','driver_rate','operator_rate','helper_rate','drive_rate','km_rate') and n>999999) or
      (k in ('minimum','adjustment') and abs(n)>999999999) or
      (k='helper_count' and n>50) or (k='drive_minutes' and n>1440) or
      (k='km' and (n>10000 or n<>round(n,2))) then
      raise exception 'Hinnastamise väli on lubatud piiridest väljas: %',k using errcode='23514';
    end if;
  end loop;
  foreach k in array array['billed_minutes','operator_minutes','helper_minutes','agreed_total'] loop
    if not(p ? k) then raise exception 'Hinnastamise väli puudub: %',k using errcode='23514'; end if;
    if p->k<>'null'::jsonb then
      if jsonb_typeof(p->k)<>'number' then raise exception 'Kontrolli arvestatavat aega või kokkuleppehinda.' using errcode='23514'; end if;
      n:=(p->>k)::numeric;
      if n<>trunc(n) or (k='agreed_total' and (n<0 or n>999999999)) or (k<>'agreed_total' and (n<1 or n>1440)) then
        raise exception 'Kontrolli arvestatavat aega või kokkuleppehinda.' using errcode='23514';
      end if;
    end if;
  end loop;
  if p ? 'billing_mode' and (jsonb_typeof(p->'billing_mode') is distinct from 'string' or not (p->>'billing_mode' in ('fixed','hourly'))) then raise exception 'Kontrolli hinnastamise viisi.' using errcode='23514'; end if;
  mode:=coalesce(p->>'billing_mode',case when p->'lift_enabled'='false'::jsonb and p->>'agreed_total' is not null then 'fixed' else 'hourly' end);
  if p ? 'work_rows' then
    if jsonb_typeof(p->'work_rows') is distinct from 'array' then raise exception 'Kontrolli tööridu.' using errcode='23514'; end if;
    if jsonb_array_length(p->'work_rows')>80 or (select count(distinct value->>'id') from jsonb_array_elements(p->'work_rows'))<>jsonb_array_length(p->'work_rows') then raise exception 'Kontrolli tööridu: kuni 80 kordumatut rida.' using errcode='23514'; end if;
    for r in select value from jsonb_array_elements(p->'work_rows') loop
      if jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'id') is distinct from 'string' or nullif(r->>'id','') is null or length(r->>'id')>120
        or jsonb_typeof(r->'label') is distinct from 'string' or nullif(btrim(r->>'label'),'') is null or length(r->>'label')>200
        or jsonb_typeof(r->'unit') is distinct from 'string' or nullif(btrim(r->>'unit'),'') is null or length(r->>'unit')>30
        or jsonb_typeof(r->'kind') is distinct from 'string' or not(r->>'kind' in ('base','extra')) or jsonb_typeof(r->'approved') is distinct from 'boolean'
        or (r ? 'declined' and jsonb_typeof(r->'declined') is distinct from 'boolean') or (r->'declined'='true'::jsonb and (r->'approved'='true'::jsonb or r->>'kind'<>'extra'))
        or (r->>'kind'='base' and (mode='hourly' or r->'approved'='false'::jsonb))
        or jsonb_typeof(r->'quantity') is distinct from 'number' or jsonb_typeof(r->'rate') is distinct from 'number' then raise exception 'Kontrolli tööridade andmeid.' using errcode='23514'; end if;
      qty:=(r->>'quantity')::numeric;rate:=(r->>'rate')::numeric;amount:=round(qty*rate);
      if qty<=0 or qty>100000 or qty<>round(qty,3) or rate<0 or rate>99999999 or rate<>trunc(rate) or amount>999999999 then raise exception 'Kontrolli töö kogust ja hinda.' using errcode='23514'; end if;
      if r->'approved'='true'::jsonb then row_sum:=row_sum+amount;if r->>'kind'='extra' then extra_sum:=extra_sum+amount;end if;end if;
    end loop;
    if row_sum>999999999 or (mode='fixed' and (p->>'agreed_total')::numeric is distinct from row_sum) or (mode='hourly' and p->>'agreed_total' is not null) then raise exception 'Kontrolli kinnitatud hinnaridade summat.' using errcode='23514'; end if;
  end if;
  if p->>'billing_mode'='fixed' and p->>'agreed_total' is null then raise exception 'Sisesta kokkuleppehind.' using errcode='23514'; end if;
  if p_start is not null and p_end>p_start then duration:=nullif(floor(extract(epoch from p_end)/60)-floor(extract(epoch from p_start)/60),0); end if;
  minutes:=coalesce((p->>'billed_minutes')::numeric,duration);
  lift:=case when (p->>'lift_enabled')::boolean then round(coalesce(minutes,0)*(p->>'lift_rate')::numeric/60) else 0 end;
  driver:=round(coalesce(minutes,0)*(p->>'driver_rate')::numeric/60);
  operator_work:=case when (p->>'operator_work')::boolean then round(coalesce((p->>'operator_minutes')::numeric,minutes,0)*(p->>'operator_rate')::numeric/60) else 0 end;
  helper:=round(coalesce((p->>'helper_minutes')::numeric,minutes,0)*(p->>'helper_rate')::numeric*(p->>'helper_count')::numeric/60);
  -- Üks edasi-tagasi sõit: kilomeetrid asendavad Tallinna sõiduaja, mitte ei lisandu sellele.
  drive:=case when (p->>'km')::numeric>0 then 0 else round((p->>'drive_minutes')::numeric*(p->>'drive_rate')::numeric/60) end;
  distance:=round((p->>'km')::numeric*(p->>'km_rate')::numeric);
  base:=lift+driver+operator_work+helper+drive+distance+(p->>'adjustment')::numeric;
  if minutes is not null then calculated:=greatest((p->>'minimum')::numeric,base)+case when mode='hourly' then extra_sum else 0 end; end if;
  total:=coalesce((p->>'agreed_total')::numeric,calculated);
  if total>999999999 then raise exception 'Objekti hind ületab lubatud piiri.' using errcode='23514'; end if;
  return jsonb_build_object('actualMinutes',duration,'minutes',minutes,'lift',lift,'driver',driver,'operator',operator_work,'helper',helper,
    'drive',drive,'distance',distance,'minimumTopUp',greatest(0,(p->>'minimum')::numeric-base),'calculated',calculated,'total',total);
end; $function$;
