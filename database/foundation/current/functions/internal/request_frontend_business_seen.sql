-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.request_frontend_business_seen(p_business uuid, p_method text, p_slots text[], p_consent boolean, p_address text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();post private.posts;x private.frontend_business_checks;
  requested uuid;address text;slots text[];now_at timestamptz;
begin
  if p_method is null or p_method not in('video','visit') or p_consent is distinct from true or p_slots is null
    or cardinality(p_slots)<>1 or p_slots[1] is null
    or p_slots[1] !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$' or p_address is not null or array_ndims(p_slots)<>1
    then raise exception 'method, availability and screenshot consent required' using errcode='22023';end if;
  if not pg_input_is_valid(p_slots[1],'timestamptz') then raise exception 'invalid date' using errcode='22023';end if;
  perform internal.validate_seen_hour(p_slots[1]::timestamptz);
  select array_agg(internal.privacy_text(s.slot,3,80) order by s.n) into slots from unnest(p_slots) with ordinality s(slot,n);
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  select * into post from private.posts p where p.id=p_business and p.owner_id=actor and p.kind in ('business','listing')
    and p.edit_of is null and p.status not in('archived','sold') for update;
  if not found then raise exception 'business unavailable for this member' using errcode='PT404';end if;
  if not internal.frontend_business_identity_reviewed(actor) then raise exception 'reviewed owner identity required' using errcode='42501';end if;
  if post.kind='listing' and (post.status<>'live' or p_method<>'video') then
    raise exception 'live item and video required' using errcode='PT409';end if;
  if p_method='visit' then
    perform pg_advisory_xact_lock(hashtextextended(post.city_id,9254));
    select nullif(btrim(data->>'location_address'),'') into address from private.post_presentations where post_id=p_business;
    if address is null or length(address) not between 5 and 300 or not exists(select 1 from private.visit_cities where city_id=post.city_id)
      then raise exception 'visit unavailable for this location' using errcode='PT409';end if;
  end if;
  now_at:=clock_timestamp();
  select * into x from private.frontend_business_checks c where c.business_id=post.id and c.kind='seen' and c.status in('pending','info_requested');
  if found then
    if x.owner_id=actor and x.status='pending' and x.seen_method=p_method and x.available_slots=slots
      and x.visit_address is not distinct from address and x.created_at>now_at-interval '10 minutes'
      then return jsonb_build_object('caseId',x.id,'status','pending','reused',true);end if;
    raise exception 'this business already has a check in progress' using errcode='PT409';
  end if;
  x.owner_id:=actor;x.seen_method:=p_method;
  perform internal.check_seen_conflict(x,null,p_slots[1]::timestamptz);
  insert into private.evidence_cases(subject_id,kind) values(actor,'business') returning id into requested;
  insert into private.frontend_business_checks(id,business_id,owner_id,kind,seen_method,visit_address,available_slots,viewed_scope,screenshots_consent_at,created_at,updated_at)
    values(requested,post.id,actor,'seen',p_method,address,slots,internal.viewed_scope(post),now_at,now_at,now_at);
  perform internal.price_draft_actor();
  return jsonb_build_object('caseId',requested,'status','pending');
end$function$;
alter function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) owner to postgres;
revoke all on function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) from public;
grant execute on function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) to authenticated;
