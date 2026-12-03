-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_staff_organisation_registrations()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.staff_actor('organisation:manage');
  return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'organisation_type',r.organisation_type,
      'website',r.website,'official_email',r.official_email,
      'applicant_name',internal.profile_public_name((select f.display_name from private.profiles f where f.account_id=r.applicant_id)),
      'created_at',r.created_at,'status',r.status,'decided_at',r.decided_at,'decision_reason',r.decision_reason,
      'letter_ready',exists(select 1 from private.evidence_artifacts a where a.id=r.letter_artifact_id and a.state='clean'),
      'organisation_id',r.organisation_id) order by r.status<>'submitted',r.created_at desc,r.id),'[]'::jsonb)
    from (select * from private.organisation_registrations x
      where x.status='submitted' or x.decided_at>statement_timestamp()-interval '90 days'
      order by x.status<>'submitted',x.created_at desc,x.id limit 200) r);
end;
$function$;
alter function internal.get_staff_organisation_registrations() owner to postgres;
revoke all on function internal.get_staff_organisation_registrations() from public;
grant execute on function internal.get_staff_organisation_registrations() to authenticated;
