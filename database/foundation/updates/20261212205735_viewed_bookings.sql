-- A viewing is independent of company registration. A business can be
-- republished by the same owner. Item approval is always post-specific.
begin;
alter table private.frontend_business_checks
  add column viewed_scope bytea,
  add column matched_selfie uuid,
  alter column business_id drop not null,
  add constraint detached_viewing_only check (business_id is not null or
    (kind='seen' and decided_at is not null and viewed_scope is not null));

create function internal.viewed_scope(p private.posts) returns bytea
language sql stable set search_path=pg_catalog as $$
  select sha256(convert_to(jsonb_build_array(p.owner_id,p.kind,p.area,p.category_key,p.activity_key,
    lower(btrim(p.title)),p.description,p.city_id,p.province_id,p.locality_label,
    (select data->>'location_address' from private.post_presentations where post_id=p.id),
    case when p.kind='listing' then jsonb_build_array(p.id,
      (select to_jsonb(d) from private.listing_details d where d.post_id=p.id),
      (select jsonb_agg(m.object_id order by m.purpose,m.position) from private.post_media m where m.post_id=p.id))
    end)::text,'UTF8'));
$$;
revoke all on function internal.viewed_scope(private.posts) from public,anon,authenticated,service_role;

-- Existing approvals stay on their original post. Only new approvals can
-- move. Keep one latest decision, including revocations, as the authority.
create function internal.repost_viewing() returns trigger
language plpgsql set search_path=pg_catalog as $$
declare prior private.frontend_business_checks; scope bytea;
begin
  if tg_op='DELETE' then
    select * into prior from private.frontend_business_checks b
      where b.business_id=old.id and b.owner_id=old.owner_id and b.kind='seen'
      and (b.status='approved' or b.revoked_at is not null)
      order by b.decided_at desc,b.id desc limit 1 for update;
    if prior.status='approved' and prior.expires_at>statement_timestamp() and prior.viewed_scope is not null then
      update private.frontend_business_checks set business_id=null where id=prior.id;
    end if;
    return old;
  end if;
  if new.status<>'live' or new.edit_of is not null or old.status='live' or
    exists(select 1 from private.frontend_business_checks b where b.business_id=new.id and b.kind='seen')
    then return new;end if;
  scope:=internal.viewed_scope(new);
  select * into prior from private.frontend_business_checks b
    where b.owner_id=new.owner_id and b.kind='seen' and b.viewed_scope=scope
      and (b.status='approved' or b.revoked_at is not null)
    order by b.decided_at desc,b.id desc limit 1 for update;
  if prior.status='approved' and prior.expires_at>statement_timestamp() and
    (prior.business_id is null or exists(select 1 from private.posts p where p.id=prior.business_id and p.status='archived'
      and not exists(select 1 from private.frontend_business_checks b where b.business_id=p.id and b.kind='seen'
        and b.id<>prior.id and (b.status='approved' or b.revoked_at is not null)))) then
    update private.frontend_business_checks set business_id=new.id where id=prior.id;
  end if;
  return new;
end$$;
revoke all on function internal.repost_viewing() from public,anon,authenticated,service_role;
create trigger keep_business_viewing before delete on private.posts for each row
  when (old.kind='business') execute function internal.repost_viewing();
create trigger restore_business_viewing after update of status on private.posts for each row
  when (new.kind='business') execute function internal.repost_viewing();

-- Count each eligible verifier once. Requests hold their hour immediately.
-- A proposal also reserves the verifier until it is answered or replaced.
create function internal.unavailable_viewing_hours(subject uuid, verifier uuid, skip_case uuid)
returns timestamptz[] language sql stable set search_path=pg_catalog as $$
  with capacity as (
    select count(distinct r.user_id) n from private.staff_roles r
    join private.current_account_access a on a.id=r.user_id
    join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
    join private.staff_capabilities v on v.role=r.role and v.capability='evidence:view'
    where r.revoked_at is null and r.user_id<>subject
  ), occupied as (
    select b.id,b.owner_id,t.at_time,t.staff from private.frontend_business_checks b
    cross join lateral (values
      (coalesce(b.scheduled_for,case when b.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$'
        and pg_input_is_valid(b.available_slots[1],'timestamptz') then b.available_slots[1]::timestamptz end),b.assigned_to),
      (b.proposed_for,b.proposed_by)) t(at_time,staff)
    where b.kind='seen' and b.status in('pending','info_requested') and b.id is distinct from skip_case
  ), hours as (
    select h from generate_series(date_trunc('hour',statement_timestamp())+interval '1 hour',
      statement_timestamp()+interval '30 days',interval '1 hour') h
    where extract(hour from h at time zone 'Africa/Johannesburg') between 10 and 16
  )
  select array(select h from hours cross join capacity left join occupied o
      on o.at_time>h-interval '1 hour' and o.at_time<h+interval '1 hour'
    group by h,n having count(distinct o.id)>=n or bool_or(o.owner_id=subject or o.staff=verifier)
    order by h);
$$;
revoke all on function internal.unavailable_viewing_hours(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function internal.check_seen_conflict(x private.frontend_business_checks, verifier uuid, t timestamptz)
returns void language plpgsql set search_path=pg_catalog as $$
begin
  perform internal.validate_seen_hour(t);
  perform pg_advisory_xact_lock(9325,(extract(epoch from t)/3600)::integer);
  if t=any(internal.unavailable_viewing_hours(x.owner_id,verifier,x.id)) then
    raise exception 'appointment conflict' using errcode='PT409';
  end if;
end$$;

-- Authorise only the accepted account selfie, during this assigned call.
-- Neither a mutable avatar nor an identity document is a substitute.
create function internal.viewing_selfie(subject uuid) returns uuid
language sql stable set search_path=pg_catalog as $$
  select a.id from private.accepted_identity_facts f
  join private.verification_identity_submissions s on s.id=f.submission_id and s.owner_id=f.owner_id
  join private.evidence_artifacts a on a.id=s.selfie_artifact_id and a.case_id=s.case_id and a.owner_id=s.owner_id
  where f.owner_id=subject and f.revoked_at is null and a.state='clean' and a.purpose='selfie'
    and (a.retain_until is null or a.retain_until>statement_timestamp() or internal.identity_record_kept(s.id))
    and internal.frontend_business_identity_reviewed(subject)
  order by f.reviewed_at desc limit 1;
$$;
revoke all on function internal.viewing_selfie(uuid) from public,anon,authenticated,service_role;

create function internal.authorize_viewing_selfie(p_case uuid,p_record boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=internal.staff_actor('evidence:view');x private.frontend_business_checks; photo uuid;
begin
  x:=internal.lock_frontend_seen_case(p_case);
  if actor=x.owner_id or actor is distinct from x.assigned_to or x.seen_method<>'video' or x.visit_report is not null
    or x.scheduled_for is null or clock_timestamp() not between x.scheduled_for and x.scheduled_for+interval '1 hour'
    then raise exception 'assigned appointment required' using errcode='42501';end if;
  photo:=internal.viewing_selfie(x.owner_id);
  if photo is null then raise exception 'selfie unavailable' using errcode='PT404';end if;
  if p_record then
    insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
      select actor,e.id,'routine_review',e.version,e.claim_generation,array[photo] from private.evidence_cases e where e.id=x.id;
  end if;
  perform internal.staff_actor('evidence:view');
  return jsonb_build_object('artifact_id',photo,'scheduled_for',x.scheduled_for);
end$$;
create function api.authorize_viewing_selfie(p_case uuid,p_record boolean)
returns jsonb language sql security invoker set search_path=pg_catalog as $$select internal.authorize_viewing_selfie(p_case,p_record)$$;
revoke all on function internal.authorize_viewing_selfie(uuid,boolean),api.authorize_viewing_selfie(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function internal.authorize_viewing_selfie(uuid,boolean),api.authorize_viewing_selfie(uuid,boolean) to authenticated;

create function internal.viewing_selfie_object(p_case uuid,p_artifact uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object('case_id',a.case_id,'object_key',a.object_key,'sha256',a.sha256,'size_bytes',a.size_bytes)
  from private.frontend_business_checks x join private.evidence_artifacts a on a.owner_id=x.owner_id
  where x.id=p_case and x.status='pending' and x.seen_method='video' and x.visit_report is null
    and statement_timestamp() between x.scheduled_for and x.scheduled_for+interval '1 hour'
    and a.id=p_artifact and a.id=internal.viewing_selfie(x.owner_id);
$$;
create function api.viewing_selfie_object(p_case uuid,p_artifact uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$select internal.viewing_selfie_object(p_case,p_artifact)$$;
revoke all on function internal.viewing_selfie_object(uuid,uuid),api.viewing_selfie_object(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function internal.viewing_selfie_object(uuid,uuid),api.viewing_selfie_object(uuid,uuid) to service_role;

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
  x.owner_id:=actor;
  perform internal.check_seen_conflict(x,null,p_slots[1]::timestamptz);
  insert into private.evidence_cases(subject_id,kind) values(actor,'business') returning id into requested;
  insert into private.frontend_business_checks(id,business_id,owner_id,kind,seen_method,visit_address,available_slots,viewed_scope,screenshots_consent_at,created_at,updated_at)
    values(requested,post.id,actor,'seen',p_method,address,slots,internal.viewed_scope(post),now_at,now_at,now_at);
  perform internal.price_draft_actor();
  return jsonb_build_object('caseId',requested,'status','pending');
end$function$;

CREATE OR REPLACE FUNCTION internal.lock_frontend_seen_case(p_case uuid)
 RETURNS private.frontend_business_checks
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare subject uuid;x private.frontend_business_checks;
begin
  select owner_id into subject from private.frontend_business_checks where id=p_case;
  if subject is null then raise exception 'business check unavailable' using errcode='PT404';end if;
  perform internal.lock_verification_subject(subject);
  perform p.id from private.posts p join private.frontend_business_checks b on b.business_id=p.id
    where b.id=p_case and p.owner_id=subject and p.kind in ('business','listing') for update of p;
  if not found then raise exception 'business owner changed' using errcode='PT409';end if;
  perform 1 from private.evidence_cases e where e.id=p_case and e.subject_id=subject and e.status='open' for update;
  if not found then raise exception 'business check is no longer open' using errcode='PT409';end if;
  select * into x from private.frontend_business_checks c where c.id=p_case and c.kind='seen' and c.status='pending' for update;
  if not found then raise exception 'seen check is no longer pending' using errcode='PT409';end if;
  return x;
end$function$;

CREATE OR REPLACE FUNCTION internal.withdraw_frontend_business_check(p_business uuid, p_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();now_at timestamptz;current_case private.frontend_business_checks;
begin
  perform internal.lock_verification_subject(actor);
  perform 1 from private.posts p where p.id=p_business and p.owner_id=actor and p.kind in ('business','listing') for update;
  if not found then raise exception 'business unavailable for this member' using errcode='PT404';end if;
  perform 1 from private.evidence_cases e where e.id=p_case and e.subject_id=actor and e.status='open' for update;
  if not found then raise exception 'no open check' using errcode='PT409';end if;
  select * into current_case from private.frontend_business_checks c
    where c.id=p_case and c.business_id=p_business and c.owner_id=actor and c.status in('pending','info_requested') for update;
  if not found then raise exception 'no open check' using errcode='PT409';end if;
  now_at:=clock_timestamp();
  update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=p_case;
  update private.frontend_business_checks set status='withdrawn',decided_at=now_at,updated_at=now_at where id=p_case;
  update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),now_at+interval '30 days')
    where case_id=p_case and state='clean';
  perform internal.price_draft_actor();return jsonb_build_object('ok',true);
end$function$;

CREATE OR REPLACE FUNCTION internal.get_my_frontend_business_checks(p_business uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();post private.posts;result jsonb;
begin
  select * into post from private.posts p where p.id=p_business and p.owner_id=actor and p.kind in ('business','listing') and p.edit_of is null;
  if not found then raise exception 'business unavailable for this member' using errcode='PT404';end if;
  select jsonb_build_object('business',jsonb_build_object('id',post.id,'name',post.title,'kind',post.kind),
    'stickers',jsonb_build_object('idReviewed',internal.frontend_business_identity_reviewed(actor),'cipc',null,
      'seen',(select jsonb_build_object('verifiedAt',c.decided_at,'expiresAt',c.expires_at,'method',c.seen_method,'city',c.public_city)
        from (select * from private.frontend_business_checks x where x.business_id=post.id and x.owner_id=actor and x.kind='seen'
          and (x.status='approved' or x.revoked_at is not null) order by x.decided_at desc,x.id desc limit 1)c
        where (c.viewed_scope is null or c.viewed_scope=internal.viewed_scope(post)) and c.status='approved' and c.expires_at>clock_timestamp() and internal.frontend_business_identity_reviewed(actor))),
    'cases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'route',null,
      'registrationNumber',null,'reasonCode',c.reason_code,'note',c.review_note,'createdAt',c.created_at,'decidedAt',c.decided_at,
      'expiresAt',c.expires_at,'seenMethod',c.seen_method,'seenScheduledFor',c.scheduled_for,'representative',null,
      'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'from',case m.author_role when 'owner' then 'You' else 'VerifyMzansi team' end,
        'mine',m.author_role='owner','body',m.body,'createdAt',m.created_at) order by m.created_at,m.id)
        from (select * from private.frontend_business_check_messages where check_id=c.id order by created_at desc,id desc limit 100)m),'[]'::jsonb))
      order by c.created_at desc,c.id desc) from (
        select * from private.frontend_business_checks x where x.business_id=post.id and x.owner_id=actor
          order by x.created_at desc,x.id desc limit 20)c),'[]'::jsonb),'linkable','[]'::jsonb) into result;
  perform internal.price_draft_actor();return result;
end$function$;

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
    'unavailable',internal.unavailable_viewing_hours(actor,null,null),
    'available',p.kind='business' and v.city_id is not null,'alert',a.business_id is not null,
    'address',case when length(btrim(pp.data->>'location_address')) between 5 and 300 then btrim(pp.data->>'location_address') end)
    from private.posts p left join private.cities c on c.id=p.city_id left join private.visit_cities v on v.city_id=p.city_id
      left join private.visit_alerts a on a.business_id=p.id and a.owner_id=actor and a.city_id=p.city_id
      left join private.post_presentations pp on pp.post_id=p.id where p.id=p_business and p.owner_id=actor));
  perform internal.price_draft_actor();
  return jsonb_set(base,'{stickers,cipc}',coalesce(sticker,'null'::jsonb))||jsonb_build_object('cases',cases,'linkable',links);
end$function$;

CREATE OR REPLACE FUNCTION internal.get_public_frontend_business_seen(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  if p_post_ids is null or cardinality(p_post_ids)>100 or coalesce(array_ndims(p_post_ids),1)<>1
    then raise exception 'bounded represented businesses required' using errcode='22023';end if;
  select coalesce(jsonb_agg(jsonb_build_object('business_id',x.business_id,'verified_at',x.decided_at,
    'expires_at',x.expires_at,'method',x.seen_method,'city',x.public_city) order by x.business_id),'[]'::jsonb) into result from (
      select distinct on(c.business_id) c.*,internal.viewed_scope(p) current_scope from private.frontend_business_checks c
      join private.posts p on p.id=c.business_id and p.owner_id=c.owner_id and p.kind in ('business','listing')
      join private.public_eligible_posts eligible on eligible.id=p.id
      where c.business_id=any(p_post_ids) and c.kind='seen' and (c.status='approved' or c.revoked_at is not null)
      order by c.business_id,c.decided_at desc,c.id desc)x
    where (x.viewed_scope is null or x.viewed_scope=x.current_scope) and x.status='approved' and x.expires_at>statement_timestamp() and internal.frontend_business_identity_reviewed(x.owner_id);
  return result;
end$function$;

CREATE OR REPLACE FUNCTION internal.get_frontend_seen_case(p_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');answer jsonb;x private.frontend_business_checks;ec private.evidence_cases;private_read boolean:=false;ids uuid[];
begin
  select * into x from private.frontend_business_checks where id=p_case and kind='seen';
  if not found then return null;end if;
  perform internal.lock_verification_subject(x.owner_id);
  select * into x from private.frontend_business_checks where id=p_case and kind='seen';
  if not found then return null;end if;
  select * into ec from private.evidence_cases where id=x.id;
  if actor<>x.owner_id and ((actor=x.assigned_to or actor=x.reviewed_by) and internal.business_check_reread_open(x.decided_at) or
    (ec.status='open' and ec.claimed_by=actor and ec.claim_expires_at>clock_timestamp())) then
    perform internal.staff_actor('evidence:view');private_read:=true;
  end if;
  if private_read then
    select coalesce(array_agg(p.artifact_id),'{}') into ids from private.frontend_business_seen_files p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.check_id=x.id and a.state='clean' and (a.retain_until is null or a.retain_until>clock_timestamp());
    insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
      values(actor,ec.id,'routine_review',ec.version,ec.claim_generation,ids);
  end if;
  select jsonb_build_object('id',x.id,'ownerId',x.owner_id,'kind','seen','status',x.status,'createdAt',x.created_at,'updatedAt',x.updated_at,
    'decidedAt',x.decided_at,'expiresAt',x.expires_at,'reviewNote',case when private_read then x.review_note end,'reasonCode',x.reason_code,
    'business',jsonb_build_object('id',p.id,'business_name',p.title,'slug',s.slug,'status',p.status,'location_city',city.label,'location_province',prov.label),
    'owner',jsonb_build_object('displayName',internal.profile_public_name(pr.display_name),'legalName',case when private_read and x.seen_method='visit' then nullif(concat_ws(' ',pr.legal_first_name,pr.legal_last_name),'') end,
      'idReviewed',internal.frontend_business_identity_reviewed(x.owner_id)),
    'seen',jsonb_build_object('method',x.seen_method,'postKind',p.kind,
      'unavailable',case when private_read and x.visit_report is null and x.status='pending'
        then internal.unavailable_viewing_hours(x.owner_id,actor,x.id) else '{}'::timestamptz[] end,
      'callPhone',case when private_read and actor=x.assigned_to and x.seen_method='video' and x.status='pending'
        and x.visit_report is null and clock_timestamp() between x.scheduled_for and x.scheduled_for+interval '1 hour'
        then (select phone from private.verification_phone_proofs where owner_id=x.owner_id and revoked_at is null) end,'address',case when private_read then x.visit_address end,
      'proposedFor',case when private_read then x.proposed_for end,'slots',case when private_read then x.available_slots end,'assignedTo',x.assigned_to,'scheduledFor',x.scheduled_for,
      'photos',case when private_read then coalesce((select jsonb_agg(jsonb_build_object('fileId',ph.artifact_id,'by',ph.verifier_id,'takenAt',ph.created_at,
        'lat',ph.latitude,'lng',ph.longitude) order by ph.created_at,ph.artifact_id) from private.frontend_business_seen_photos ph
        where ph.artifact_id=any(ids)),'[]'::jsonb) else '[]'::jsonb end,
      'report',case when private_read and x.visit_report is not null then x.visit_report||jsonb_build_object('by',x.report_by,'at',x.report_at) end),
    'files',case when private_read then coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',ph.kind,
      'content_type',ph.mime,'size_bytes',a.size_bytes,'created_at',a.created_at,'quarantined',false,'purged_at',a.deleted_at)
      order by a.created_at,a.id) from private.evidence_artifacts a join private.frontend_business_seen_files ph on ph.artifact_id=a.id
      where a.id=any(ids)),'[]'::jsonb) else '[]'::jsonb end,
    'messages',case when private_read then coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'author_id',m.author_id,
      'author_role',m.author_role,'body',m.body,'created_at',m.created_at,'attachment_file_id',case when m.attachment_file_id=any(ids) then m.attachment_file_id end) order by m.created_at,m.id)
      from (select * from private.frontend_business_check_messages where check_id=x.id order by created_at desc,id desc limit 100)m),'[]'::jsonb)
      else '[]'::jsonb end)
  into answer from private.posts p left join private.post_slugs s on s.post_id=p.id left join private.profiles pr on pr.account_id=x.owner_id
    left join private.cities city on city.id=p.city_id left join private.provinces prov on prov.id=p.province_id
    where p.id=x.business_id and p.owner_id=x.owner_id;
  perform internal.staff_actor('queue:view');return answer;
end$function$;

CREATE OR REPLACE FUNCTION internal.get_frontend_seen_queue(p_tab text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');answer jsonb;
begin
  if p_tab is null or p_tab not in('review','representatives','visits','conflicts','renewals','exceptions','waiting','decided')
    then raise exception 'valid business review queue required' using errcode='22023';end if;
  with cases as (
    select x.*,p.title as business_name,internal.profile_public_name(pr.display_name) as owner_name,
      case when x.status='info_requested' then 'waiting' when x.status='pending' then 'visits' else 'decided' end tab,
      e.claimed_by=actor and e.claim_expires_at>clock_timestamp() as mine
    from private.frontend_business_checks x join private.posts p on p.id=x.business_id
    join private.evidence_cases e on e.id=x.id left join private.profiles pr on pr.account_id=x.owner_id
    where x.kind='seen' and x.owner_id<>actor
  )
  select jsonb_build_object('actor_id',actor,
    'counts',jsonb_build_object('visits',(select count(*) from cases where tab='visits'),
      'waiting',(select count(*) from cases where tab='waiting'),'decided',null,
      'review',0,'representatives',0,'conflicts',0,'renewals',0,'exceptions',0),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'kind','seen','route',null,'status',x.status,
      'businessId',x.business_id,'businessName',coalesce(x.business_name,'Business'),'ownerName',coalesce(x.owner_name,'Member'),
      'method',x.seen_method,'assignedToMe',coalesce(x.assigned_to=actor,false),
      'stage',case when x.visit_report is not null then 'review' when x.proposed_for is not null then 'proposed'
        when x.scheduled_for is not null then 'booked' else 'requested' end,
      'appointment',coalesce(x.scheduled_for,x.proposed_for,case when x.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$'
        and pg_input_is_valid(x.available_slots[1],'timestamptz') then x.available_slots[1]::timestamptz end),
      'registrationNumber',null,'red',0,'amber',0,'createdAt',x.created_at,'updatedAt',x.updated_at,
      'exceptionPending',false,'conflict',false,'renewal',false) order by x.sort_at,x.id)
      from (select c.*,case when p_tab='decided' then -extract(epoch from c.decided_at) else extract(epoch from c.created_at) end sort_at
        from cases c where c.tab=p_tab
        order by sort_at,id limit 200)x),'[]'::jsonb)) into answer;
  perform internal.staff_actor('queue:view');return answer;
end$function$;

CREATE OR REPLACE FUNCTION internal.get_frontend_business_review_queue(p_tab text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');seen jsonb;result jsonb;
begin
  seen:=internal.get_frontend_seen_queue(p_tab);
  with rows as (
    select x.id,x.kind,x.status,x.business_id,x.created_at,x.updated_at,x.decided_at,d.route,d.registration_number,d.renewal,
      coalesce(p.title,'Business') business_name,coalesce(internal.profile_public_name(pr.display_name),'Member') owner_name,
      e.claimed_by=actor and e.claim_expires_at>clock_timestamp() mine,
      exists(select 1 from private.frontend_cipc_exceptions exc where exc.check_id=x.id and exc.official_file=d.official_file and exc.confirmed_at is null) exception_pending,
      exists(select 1 from private.account_companies s where s.registration_number=d.registration_number and s.owner_id<>x.owner_id and s.expires_at>statement_timestamp()) conflict
    from private.frontend_business_checks x join private.frontend_cipc_reviews d on d.check_id=x.id and d.submitted_at is not null
    join private.posts p on p.id=x.business_id join private.evidence_cases e on e.id=x.id
    left join private.profiles pr on pr.account_id=x.owner_id where x.owner_id<>actor
  ), labelled as (
    select r.*,case when status not in('pending','info_requested') then 'decided'
      when status='info_requested' then 'waiting' when exception_pending then 'exceptions'
      when conflict then 'conflicts' when route='representative' then 'representatives'
      when renewal then 'renewals' else 'review' end tab from rows r
  ), merged as (
    select j.value item from jsonb_array_elements(seen->'rows') j
    union all
    select jsonb_build_object('id',x.id,'kind',x.kind,'route',x.route,'status',x.status,'businessId',x.business_id,
      'businessName',x.business_name,'ownerName',x.owner_name,'registrationNumber',x.registration_number,
      'red',case when x.conflict then 1 else 0 end,'amber',case when x.renewal then 1 else 0 end,
      'createdAt',x.created_at,'updatedAt',x.updated_at,'exceptionPending',x.exception_pending,'conflict',x.conflict,'renewal',x.renewal)
    from labelled x where x.tab=p_tab or (p_tab not in ('decided','visits') and x.tab<>'decided' and x.mine)
  )
  select jsonb_build_object('actor_id',actor,
    'counts',(select jsonb_object_agg(k,case when k='decided' then null else (seen->'counts'->>k)::bigint+(select count(*) from labelled where tab=k) end)
      from jsonb_object_keys(seen->'counts') k),
    'rows',coalesce((select jsonb_agg(r.item) from (select item from merged order by
      case when p_tab='decided' then -(extract(epoch from (item->>'updatedAt')::timestamptz)) else -(item->>'red')::integer end,
      (item->>'createdAt')::timestamptz,item->>'id' limit 200)r),'[]'::jsonb)) into result;
  if p_tab='visits' then
    result:=result||jsonb_build_object('cities',(select coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'label',c.label||', '||p.label,'enabled',v.city_id is not null,
      'waiting',(select count(*) from private.visit_alerts a where a.city_id=c.id)) order by c.label,c.id),'[]'::jsonb)
      from private.cities c join private.provinces p on p.id=c.province_id left join private.visit_cities v on v.city_id=c.id));
  end if;
  perform internal.staff_actor('queue:view');return result;
end$function$;

CREATE OR REPLACE FUNCTION internal.report_frontend_seen_check(p_case uuid, p_expected timestamp with time zone, p_report jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('case:claim');x private.frontend_business_checks;now_at timestamptz;products text;notes text;photo uuid;
begin
  x:=internal.lock_frontend_seen_case(p_case);actor:=internal.staff_actor('case:claim');now_at:=clock_timestamp();
  if x.assigned_to is distinct from actor or x.owner_id=actor then raise exception 'assigned verifier required' using errcode='42501';end if;
  if x.scheduled_for is null or x.updated_at is distinct from p_expected or x.visit_report is not null then raise exception 'business check changed' using errcode='PT409';end if;
  if x.seen_method='video' then
    if now_at<x.scheduled_for then raise exception 'call has not started' using errcode='PT409';end if;
    if p_report->>'outcome'='seen' then
      photo:=internal.viewing_selfie(x.owner_id);
      if now_at>x.scheduled_for+interval '1 hour' or photo is null or p_report->>'identityConfirmed' is distinct from 'true'
        or not exists(select 1 from private.evidence_access_log l where l.case_id=x.id and l.staff_id=actor
          and l.accessed_at>=x.scheduled_for and photo=any(l.artifact_ids))
        then raise exception 'compare the account selfie during the appointment' using errcode='PT409';end if;
    end if;
  end if;
  if p_report->>'outcome'='seen' and not exists(select 1 from private.posts p where p.id=x.business_id
    and p.status not in('sold','archived') and (x.viewed_scope is null or x.viewed_scope=internal.viewed_scope(p)))
    then raise exception 'post changed since booking' using errcode='PT409';end if;
  if p_report is null or jsonb_typeof(p_report)<>'object' or octet_length(p_report::text)>8000
    or exists(select 1 from jsonb_object_keys(p_report) k where k not in('outcome','identityConfirmed','signage','productsSeen','premisesType','notes','city'))
    or coalesce(p_report->>'outcome','') not in('seen','not_confirmed')
    or (x.seen_method='visit' and coalesce(p_report->>'premisesType','') not in('shop','home_based','market_stall','mobile_service','online_with_stock','office'))
    or jsonb_typeof(p_report->'identityConfirmed') is distinct from 'boolean' or jsonb_typeof(p_report->'signage') is distinct from 'boolean'
    then raise exception 'valid business visit report required' using errcode='22023';end if;
  products:=internal.privacy_text(p_report->>'productsSeen',3,500);
  if nullif(p_report->>'notes','') is not null then notes:=internal.privacy_text(p_report->>'notes',1,1000);end if;
  if x.seen_method='visit' and p_report->>'outcome'='seen' and (select count(*) from private.frontend_business_seen_photos p join private.evidence_artifacts a on a.id=p.artifact_id
    where p.check_id=x.id and p.verifier_id=actor and a.state='clean' and a.retain_until>now_at and p.content_digest=a.content_sha256)<3
    then raise exception 'three distinct confirmed photographs required' using errcode='PT409';end if;
  update private.frontend_business_checks set matched_selfie=photo,viewed_scope=(select internal.viewed_scope(p) from private.posts p where p.id=x.business_id),proposed_for=null,proposed_by=null,visit_report=jsonb_build_object('outcome',p_report->>'outcome','identityConfirmed',p_report->'identityConfirmed',
    'signage',p_report->'signage','productsSeen',products,'premisesType',case when x.seen_method='visit' then p_report->>'premisesType' end,'notes',notes,
    'city',case when p_report->>'city' is not null then internal.privacy_text(p_report->>'city',1,80) end),
    report_by=actor,report_at=now_at,updated_at=now_at where id=x.id;
  update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
  perform internal.staff_actor('case:claim');
  return jsonb_build_object('ok',true,'updatedAt',now_at);
end$function$;

CREATE OR REPLACE FUNCTION internal.decide_frontend_seen_check(p_case uuid, p_expected timestamp with time zone, p_action text, p_generation text, p_nonce uuid, p_note text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('verification:decide_routine');x private.frontend_business_checks;c private.evidence_cases;
  now_at timestamptz;new_status text;notes text;city text;
begin
  if p_action is null or p_action not in('approve','reject','request_info') or (p_reason is not null and p_reason !~ '^[a-z0-9_]{1,80}$')
    then raise exception 'valid seen decision required' using errcode='22023';end if;
  if nullif(btrim(p_note),'') is not null then notes:=internal.privacy_text(p_note,1,1000);end if;
  x:=internal.lock_frontend_seen_case(p_case);actor:=internal.staff_actor('verification:decide_routine');now_at:=clock_timestamp();
  if actor=x.owner_id or (p_action='approve' and actor in(x.assigned_to,x.report_by))
    then raise exception 'an independent staff reviewer is required' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected then raise exception 'business check changed' using errcode='PT409';end if;
  select * into c from private.evidence_cases where id=x.id;
  perform internal.assert_evidence_claim(c,actor,p_generation,p_nonce);
  if p_action='request_info' then
    notes:=internal.privacy_text(p_note,1,1000);
    insert into private.frontend_business_check_messages(check_id,author_id,author_role,body) values(x.id,actor,'staff',notes);
    update private.frontend_business_checks set status='info_requested',updated_at=now_at where id=x.id;
    update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
    perform internal.staff_actor('verification:decide_routine');
    return jsonb_build_object('caseId',x.id,'status','info_requested');
  end if;
  if p_action='approve' then
    if x.report_by is null or x.report_by is distinct from x.assigned_to
      or x.visit_report->>'outcome' is distinct from 'seen' or x.visit_report->>'identityConfirmed' is distinct from 'true'
      or not internal.frontend_business_identity_reviewed(x.owner_id)
      or not exists(select 1 from private.posts p where p.id=x.business_id and p.status not in('sold','archived')
        and (x.viewed_scope is null or x.viewed_scope=internal.viewed_scope(p)))
      or (x.seen_method='video' and (x.matched_selfie is null or x.matched_selfie is distinct from internal.viewing_selfie(x.owner_id)))
      or (x.seen_method='visit' and (select count(*) from private.frontend_business_seen_photos p join private.evidence_artifacts a on a.id=p.artifact_id
        where p.check_id=x.id and p.verifier_id=x.report_by and a.state='clean' and a.retain_until>now_at and a.content_sha256=p.content_digest)<3)
      then raise exception 'current viewing evidence required' using errcode='PT409';end if;
    if x.seen_method='visit' then
      select coalesce((select y.label from private.cities y where y.province_id=p.province_id
          and lower(y.label)=lower(x.visit_report->>'city') order by y.id limit 1),city_ref.label)
      into city from private.posts p left join private.cities city_ref on city_ref.id=p.city_id where p.id=x.business_id;
    end if;
    new_status:='approved';
  else new_status:='rejected';end if;
  update private.frontend_business_checks set status=new_status,review_note=notes,reviewed_by=actor,public_city=city,reason_code=p_reason,
    decided_at=now_at,updated_at=now_at,expires_at=case when new_status='approved' then now_at+interval '365 days' end where id=x.id;
  update private.evidence_cases set status='decided',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
  update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),now_at+interval '30 days')
    where case_id=x.id and state='clean';
  perform internal.staff_actor('verification:decide_routine');
  return jsonb_build_object('caseId',x.id,'status',new_status);
end$function$;

notify pgrst,'reload schema';
commit;
