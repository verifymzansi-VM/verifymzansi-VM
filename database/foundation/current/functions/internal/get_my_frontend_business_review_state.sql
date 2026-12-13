-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_my_frontend_business_review_state(p_business uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();base jsonb;sticker jsonb;cases jsonb;links jsonb;
begin
  base:=internal.get_my_frontend_business_checks(p_business);
  select jsonb_build_object('verifiedAt',s.decided_at,'expiresAt',s.expires_at,'registrationNumber',s.registration_number,
    'registeredName',s.registered_name,'role',s.accepted_role,'position',s.position_title,'showFullRegisteredOffice',s.display_full_office,
    'registeredOffice',s.registered_office) into sticker from private.frontend_current_cipc_stickers s where s.business_id=p_business and s.owner_id=actor;
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'status',case when x.revoked_at is not null then 'revoked' else x.status end,
    'route',d.route,'registrationNumber',d.registration_number,'reasonCode',x.reason_code,'note',x.review_note,
    'createdAt',x.created_at,'decidedAt',x.decided_at,'expiresAt',x.expires_at,'updatedAt',x.updated_at,'proposedFor',x.proposed_for,
    'needsDocuments',x.kind='cipc' and x.decided_at is null and not internal.cipc_files_ready(x.id),
    'requestedFor',case when x.kind='seen' and x.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$' then x.available_slots[1] end,
    'callerPhone',case when x.status='pending' and x.report_at is null then x.caller_phone end,
    'reported',x.report_at is not null,'seenMethod',x.seen_method,'seenScheduledFor',x.scheduled_for,
    'representative',case when d.route='representative' then jsonb_build_object('email',d.representative_email,'position',d.representative_position,
      'emailVerified',d.representative_verified_at is not null,'codeSent',exists(select 1 from private.frontend_cipc_email_codes code where code.check_id=x.id and code.sent_at is not null)) end,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'from',case m.author_role when 'owner' then 'You' else 'VerifyMzansi team' end,
      'mine',m.author_role='owner','body',m.body,'createdAt',m.created_at) order by m.created_at,m.id)
      from (select * from private.frontend_business_check_messages where check_id=x.id order by created_at desc,id desc limit 100)m),'[]'::jsonb))
    order by x.created_at desc,x.id desc),'[]'::jsonb) into cases
    from (select b.* from private.frontend_business_checks b left join private.frontend_cipc_reviews d0 on d0.check_id=b.id
      where b.business_id=p_business and b.owner_id=actor and (b.kind='seen' or d0.submitted_at is not null or b.decided_at is null)
      order by b.created_at desc,b.id desc limit 20)x left join private.frontend_cipc_reviews d on d.check_id=x.id;
  select coalesce(jsonb_agg(jsonb_build_object('businessId',x.business_id,'businessName',x.title,'registrationNumber',x.registration_number,'registeredName',x.registered_name)
    order by x.title,x.business_id),'[]'::jsonb) into links from (
      select s.check_id business_id,s.registered_name title,s.registration_number,s.registered_name
      from private.current_account_companies s where s.owner_id=actor
        and s.registration_number is distinct from (sticker->>'registrationNumber')
      order by s.registered_name,s.registration_number limit 100)x;
  base:=base||jsonb_build_object('visits',(select jsonb_build_object('city',c.label,
    'unavailable',internal.unavailable_viewing_hours(actor,null,null,false),
    'videoUnavailable',internal.unavailable_viewing_hours(actor,null,null,true),
    'available',p.kind='business' and v.city_id is not null,'alert',a.business_id is not null,
    'address',case when length(btrim(pp.data->>'location_address')) between 5 and 300 then btrim(pp.data->>'location_address') end)
    from private.posts p left join private.cities c on c.id=p.city_id left join private.visit_cities v on v.city_id=p.city_id
      left join private.visit_alerts a on a.business_id=p.id and a.owner_id=actor and a.city_id=p.city_id
      left join private.post_presentations pp on pp.post_id=p.id where p.id=p_business and p.owner_id=actor));
  perform internal.price_draft_actor();
  return jsonb_set(base,'{stickers,cipc}',coalesce(sticker,'null'::jsonb))||jsonb_build_object('cases',cases,'linkable',links);
end$function$;
alter function internal.get_my_frontend_business_review_state(uuid) owner to postgres;
revoke all on function internal.get_my_frontend_business_review_state(uuid) from public;
grant execute on function internal.get_my_frontend_business_review_state(uuid) to authenticated;
