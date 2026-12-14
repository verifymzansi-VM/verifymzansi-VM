-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.limit_business_upload()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if new.purpose in ('registration','business_reply_attachment','business_visit_photo')
    and exists(select 1 from private.evidence_cases c where c.id=new.case_id and c.kind='business') then
    new.retain_until:=least(new.retain_until,new.created_at+interval '30 days');
  end if;
  return new;
end$function$;
alter function internal.limit_business_upload() owner to postgres;
revoke all on function internal.limit_business_upload() from public;
