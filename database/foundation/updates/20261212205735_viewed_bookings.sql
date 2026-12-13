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
-- Senior reviewers manage the list of official work phones. Only a booked
-- applicant sees the selected line, and no personal profile number is used.
create table private.viewing_lines(
  phone text primary key check(phone ~ '^[+]27[1-9][0-9]{8}$'),
  verifier uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default statement_timestamp()
);
alter table private.viewing_lines enable row level security;
revoke all on private.viewing_lines from public, anon, authenticated, service_role;
alter table private.frontend_business_checks add column caller_phone text, add column proposed_phone text;
alter table private.business_check_notices add column caller_phone text;

create function internal.manage_viewing_line(p_phone text,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=internal.staff_actor('decision:approve');
begin
  if p_phone is null or p_phone !~ '^[+]27[1-9][0-9]{8}$' or p_enabled is null then
    raise exception 'invalid viewing line' using errcode='22023';end if;
  if p_enabled then
    insert into private.viewing_lines(phone,verifier) values(p_phone,actor) on conflict do nothing;
  else
    perform 1 from private.viewing_lines where phone=p_phone for update;
    if exists(select 1 from private.frontend_business_checks b where b.status in ('pending','info_requested') and b.visit_report is null
      and ((b.caller_phone=p_phone and b.scheduled_for+interval '1 hour'>clock_timestamp())
        or (b.proposed_phone=p_phone and b.proposed_for>clock_timestamp()))) then
      raise exception 'appointment conflict' using errcode='PT409';end if;
    delete from private.viewing_lines where phone=p_phone;
  end if;
  perform internal.staff_actor('decision:approve');
  return jsonb_build_object('ok',true);
end$$;
create function api.manage_viewing_line(p_phone text,p_enabled boolean) returns jsonb
language sql set search_path=pg_catalog as $$select internal.manage_viewing_line(p_phone,p_enabled)$$;
revoke all on function internal.manage_viewing_line(text,boolean),api.manage_viewing_line(text,boolean) from public,anon,service_role;
grant execute on function internal.manage_viewing_line(text,boolean),api.manage_viewing_line(text,boolean) to authenticated;

create function internal.reserve_viewing_line(p_case uuid,p_phone text,t timestamptz) returns text
language plpgsql set search_path=pg_catalog as $$
declare chosen text;
begin
  perform pg_advisory_xact_lock(9325,(extract(epoch from t)/3600)::integer);
  select l.phone into chosen from private.viewing_lines l where (p_phone is null or l.phone=p_phone)
    and not exists(select 1 from private.frontend_business_checks b where b.kind='seen'
      and b.status in('pending','info_requested') and b.id<>p_case and
      ((b.caller_phone=l.phone and b.scheduled_for between t-interval '59 minutes' and t+interval '59 minutes')
        or (b.proposed_phone=l.phone and b.proposed_for between t-interval '59 minutes' and t+interval '59 minutes')))
    order by l.added_at,l.phone limit 1 for share;
  if chosen is null then raise exception 'appointment conflict' using errcode='PT409';end if;
  return chosen;
end$$;
revoke all on function internal.reserve_viewing_line(uuid,text,timestamptz) from public,anon,authenticated,service_role;

create function internal.unavailable_viewing_hours(subject uuid, verifier uuid, skip_case uuid, video boolean)
returns timestamptz[] language sql stable set search_path=pg_catalog as $$
  with capacity as (
    select count(distinct r.user_id) n,(select count(*) from private.viewing_lines) lines from private.staff_roles r
    join private.current_account_access a on a.id=r.user_id
    join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
    join private.staff_capabilities v on v.role=r.role and v.capability='evidence:view'
    where r.revoked_at is null and r.user_id<>subject
  ), occupied as (
    select b.id,b.owner_id,t.at_time,t.staff,b.seen_method from private.frontend_business_checks b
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
    group by h,n,lines having count(distinct o.id)>=n
      or (video and count(distinct o.id) filter(where o.seen_method='video')>=lines) or bool_or(o.owner_id=subject or o.staff=verifier)
    order by h);
$$;
revoke all on function internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

create or replace function internal.check_seen_conflict(x private.frontend_business_checks, verifier uuid, t timestamptz)
returns void language plpgsql set search_path=pg_catalog as $$
begin
  perform internal.validate_seen_hour(t);
  perform pg_advisory_xact_lock(9325,(extract(epoch from t)/3600)::integer);
  if t=any(internal.unavailable_viewing_hours(x.owner_id,verifier,x.id,x.seen_method='video')) then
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
  x.owner_id:=actor;x.seen_method:=p_method;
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
        then internal.unavailable_viewing_hours(x.owner_id,actor,x.id,x.seen_method='video') else '{}'::timestamptz[] end,
      'lines',case when private_read and x.seen_method='video' and x.status='pending' then array(select phone from private.viewing_lines order by added_at,phone) else '{}'::text[] end,
      'callerPhone',case when private_read and x.seen_method='video' and x.status='pending' then x.caller_phone end,
      'callPhone',case when private_read and exists(select 1 from private.viewing_lines where phone=x.caller_phone) and actor=x.assigned_to and x.seen_method='video' and x.status='pending'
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
    result:=result||jsonb_build_object('lines',array(select phone from private.viewing_lines order by added_at,phone),'cities',(select coalesce(jsonb_agg(jsonb_build_object(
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

create function internal.schedule_viewing_call(p_case uuid, p_expected timestamp with time zone, p_scheduled timestamp with time zone, p_phone text, p_generation text DEFAULT NULL::text, p_nonce uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('case:claim');x private.frontend_business_checks;c private.evidence_cases;now_at timestamptz;line text;
begin
  x:=internal.lock_frontend_seen_case(p_case);actor:=internal.staff_actor('case:claim');now_at:=clock_timestamp();
  if x.owner_id=actor then raise exception 'self review is not allowed' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.visit_report is not null then raise exception 'business check changed' using errcode='PT409';end if;
  perform internal.check_seen_conflict(x,actor,p_scheduled);
  if x.assigned_to is distinct from actor then
    if x.assigned_to is not null then perform internal.staff_actor('decision:approve');end if;
    select * into c from private.evidence_cases where id=x.id;
    perform internal.assert_evidence_claim(c,actor,p_generation,p_nonce);
  end if;
  if x.seen_method='video' then
    perform internal.staff_actor('evidence:view');
    line:=internal.reserve_viewing_line(x.id,p_phone,p_scheduled);
  elsif p_phone is not null then raise exception 'appointment conflict' using errcode='PT409';end if;
  if x.seen_method='video' and x.scheduled_for=p_scheduled and x.assigned_to=actor and line is distinct from x.caller_phone then
    update private.frontend_business_checks set caller_phone=line,updated_at=now_at where id=x.id;
  elsif x.scheduled_for is null and x.available_slots=array[to_char(p_scheduled at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')] then
    update private.frontend_business_checks set assigned_to=actor,scheduled_for=p_scheduled,caller_phone=line,proposed_phone=null,proposed_for=null,proposed_by=null,updated_at=now_at where id=x.id;
  else
    if x.scheduled_for=p_scheduled or x.proposed_for=p_scheduled then raise exception 'choose another hour' using errcode='PT409';end if;
    update private.frontend_business_checks set proposed_phone=line,proposed_by=actor,proposed_for=p_scheduled,updated_at=now_at where id=x.id;
    insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
      values(x.id,actor,'staff','Can you make a one-hour check on '||to_char(p_scheduled at time zone 'Africa/Johannesburg','DD Mon YYYY at HH24:MI')||' SAST? Open the booking to respond.');
  end if;
  perform internal.staff_actor('case:claim');
  return jsonb_build_object('ok',true,'updatedAt',now_at);
end$function$;
revoke all on function internal.schedule_viewing_call(uuid,timestamptz,timestamptz,text,text,uuid) from public,anon,service_role;
grant execute on function internal.schedule_viewing_call(uuid,timestamptz,timestamptz,text,text,uuid) to authenticated;
create function api.schedule_viewing_call(p_case uuid,p_expected timestamptz,p_scheduled timestamptz,p_phone text,p_generation text default null,p_nonce uuid default null)
returns jsonb language sql set search_path=pg_catalog as $$
  select internal.schedule_viewing_call(p_case,p_expected,p_scheduled,p_phone,p_generation,p_nonce)
$$;
revoke all on function api.schedule_viewing_call(uuid,timestamptz,timestamptz,text,text,uuid) from public,anon,service_role;
grant execute on function api.schedule_viewing_call(uuid,timestamptz,timestamptz,text,text,uuid) to authenticated;

create or replace function internal.schedule_frontend_seen_check(p_case uuid,p_expected timestamptz,p_scheduled timestamptz,p_generation text default null,p_nonce uuid default null)
returns jsonb language sql security definer set search_path=pg_catalog as $$
  select internal.schedule_viewing_call(p_case,p_expected,p_scheduled,null,p_generation,p_nonce)
$$;

CREATE OR REPLACE FUNCTION internal.answer_seen_proposal(p_business uuid, p_case uuid, p_expected timestamp with time zone, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$

declare actor uuid:=internal.price_draft_actor(); x private.frontend_business_checks;
begin
  x:=internal.lock_frontend_seen_case(p_case);
  if x.business_id<>p_business or x.owner_id<>actor then raise exception 'owner required' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.visit_report is not null or x.proposed_for is null or p_accept is null
    then raise exception 'booking changed' using errcode='PT409'; end if;
  if p_accept then
    if not internal.frontend_business_identity_reviewed(actor) then raise exception 'reviewed owner required' using errcode='PT409';end if;
    if not exists(select 1 from private.staff_roles r join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
        join private.current_account_access a on a.id=r.user_id where r.user_id=x.proposed_by and r.revoked_at is null)
      then raise exception 'verifier unavailable' using errcode='PT409'; end if;
    perform internal.check_seen_conflict(x,x.proposed_by,x.proposed_for);
    if x.seen_method='video' then x.proposed_phone:=internal.reserve_viewing_line(x.id,x.proposed_phone,x.proposed_for);end if;
  end if;
  update private.frontend_business_checks set caller_phone=case when p_accept then x.proposed_phone else x.caller_phone end,proposed_phone=null,proposed_for=null,proposed_by=null,updated_at=clock_timestamp(),
    scheduled_for=case when p_accept then x.proposed_for else x.scheduled_for end,
    assigned_to=case when p_accept then x.proposed_by else x.assigned_to end where id=x.id;
  insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
    values(x.id,actor,'owner',case when p_accept then 'I accepted the proposed time.' else 'I cannot make the proposed time. Please offer another hour.' end);
  return jsonb_build_object('ok',true);
end
$function$;

create or replace trigger notify_frontend_business_outcome after update of status, scheduled_for, caller_phone on private.frontend_business_checks for each row execute function internal.notify_frontend_business_check();

CREATE OR REPLACE FUNCTION internal.notify_frontend_business_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.frontend_business_checks;event_id uuid:=gen_random_uuid();outcome text;visit timestamptz;
begin
  if tg_table_name='frontend_business_check_messages' then
    if new.author_role<>'staff' then return new;end if;
    select * into x from private.frontend_business_checks where id=new.check_id and status in('pending','info_requested');
    if not found then return new;end if;
    outcome:='message';
  else
    x:=new;
    if not ((new.status is distinct from old.status and (new.status in('approved','rejected') or new.revoked_at is not null))
      or new.scheduled_for is distinct from old.scheduled_for or new.caller_phone is distinct from old.caller_phone) then return new;end if;
    -- A decision wins over a booking changed in the same step.
    outcome:=case when new.status is distinct from old.status and new.revoked_at is not null then 'removed'
      when new.status is distinct from old.status and new.status='approved' then 'approved'
      when new.status is distinct from old.status and new.status='rejected' then 'not_approved'
      when new.scheduled_for is not null then 'visit_booked' else 'visit_cancelled' end;
    if outcome='visit_booked' then visit:=new.scheduled_for;end if;
  end if;
  insert into private.business_check_notices(event_id,check_id,outcome,visit_at,caller_phone)
    values(event_id,x.id,outcome,visit,case when visit is not null then x.caller_phone end);
  insert into private.notifications(account_id,kind,subject_id,post_id) values(x.owner_id,'business_check_update',event_id,x.business_id);
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key) values('business_check_update',event_id,x.owner_id,'business_check_update:'||event_id);
  perform internal.signal_owner_inbox(x.owner_id);
  return new;
end$function$;

CREATE OR REPLACE FUNCTION internal.list_my_frontend_notices(p_limit integer, p_unread boolean, p_before timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 or p_unread is null then raise exception 'invalid notification query' using errcode='22023'; end if;
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',n.id,'kind',n.kind,'post_id',n.post_id,'post_title',p.title,'organisation_name',o.name,'organisation_slug',o.slug,
    'warning_reason',case when n.kind='account_warning' then (select r.reason from private.frontend_report_action_receipts r join private.frontend_account_warnings w on w.receipt_id=r.id where w.account_id=actor and r.id=n.subject_id) end,'created_at',n.created_at,'read_at',n.read_at,
    -- 20261211133000: a business check update's badge, what happened and the
    -- booked time; a badge renewal reminder's badge and end date.
    'visit_available',coalesce(n.kind='business_check_update' and n.subject_id=n.post_id,false),'check_kind',c.kind,'check_outcome',b.outcome,'check_visit_at',b.visit_at,'check_caller_phone',b.caller_phone,
    'check_ends_at',case when n.kind='sticker_renewal_reminder' then c.expires_at end) order by n.created_at desc,n.id desc)
    from (select * from private.notifications n where n.account_id=actor and (n.kind<>'account_warning' or exists(
    select 1 from private.frontend_account_warnings w where w.account_id=actor and w.receipt_id=n.subject_id))
      and not exists(select 1 from private.notification_dismissals d where d.notification_id=n.id)
      and (not p_unread or n.read_at is null) and (p_before is null or n.created_at<p_before)
      order by n.created_at desc,n.id desc limit p_limit) n
    left join private.posts p on p.id=n.post_id left join private.organisations o on o.id=n.organisation_id
    left join private.business_check_notices b on n.kind='business_check_update' and b.event_id=n.subject_id
    left join private.frontend_business_checks c on c.owner_id=actor and c.id=case n.kind
      when 'business_check_update' then b.check_id when 'sticker_renewal_reminder' then n.subject_id end),'[]'::jsonb),
    'unread_count',(select count(*) from private.notifications n where n.account_id=actor and (n.kind<>'account_warning' or exists(
    select 1 from private.frontend_account_warnings w where w.account_id=actor and w.receipt_id=n.subject_id)) and n.read_at is null)) into result;
  perform internal.price_draft_actor(); return result;
end;
$function$;

CREATE OR REPLACE FUNCTION internal.claim_supported_notification_outbox(p_supported_kinds text[], p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  -- Each kind once; 37 kinds since the rejected post emails (20261211133000).
  -- Payment messages are handed out before every other kind, so one claim
  -- with every kind keeps their priority (20261210104628).
  if p_supported_kinds is null or cardinality(p_supported_kinds) not between 1 and 37 or coalesce(array_ndims(p_supported_kinds),0)<>1
    or (select count(distinct coalesce(k,'')) from unnest(p_supported_kinds) k)<>cardinality(p_supported_kinds) then raise exception 'supported mail kinds required' using errcode='22023';end if;
  if exists(select 1 from unnest(p_supported_kinds) k where k is null or k not in('payment_completed','payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder','draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received','account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice','free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite','organisation_application_received','organisation_application_decided','organisation_membership_ended','organisation_membership_ending','organisation_registration_decided','event_ended','post_rejected','post_changes_rejected')) then raise exception 'unsupported mail kind' using errcode='22023';end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid limit' using errcode='22023'; end if;
  with due as (select id from private.outbox_events where kind=any(p_supported_kinds) and processed_at is null
    and delivery_attempts<8 and delivery_after<=statement_timestamp()
    and (delivery_until is null or delivery_until<statement_timestamp())
    order by kind not in('payment_completed','payment_reversed','payment_reconciliation_required'),created_at,id
    for update skip locked limit p_limit), claimed as (
    update private.outbox_events o set delivery_attempts=o.delivery_attempts+1,
      delivery_claim=pg_catalog.gen_random_uuid(),delivery_until=statement_timestamp()+interval '90 seconds'
    from due where o.id=due.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'kind',o.kind,'subject_id',o.subject_id,
    'owner_id',o.owner_id,'claim_token',o.delivery_claim,'locked_until',o.delivery_until,
    'attempts',o.delivery_attempts,'recipient',case when u.email_confirmed_at is not null and not u.is_anonymous and (o.kind not in('account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','verification_returned','invoice_issued') or not exists(select 1 from private.account_closures c where c.user_id=u.id))
      and (o.kind<>'slot_renewal_reminder' or internal.slot_renewal_due(o.subject_id,o.owner_id)
        -- B4: a package's renewal reminder, while the package can still be renewed.
        or (sg.package_id is not null and internal.slot_package_renewal_end(o.owner_id,sg.package_id) is not null))
      and (o.kind<>'term_ending_notice' or internal.term_ending_notice_due(o.subject_id,o.owner_id))
      -- B4: a package team invitation, while it waits for an answer.
      and (o.kind<>'package_team_invite' or exists(select 1 from private.package_team_invites i
        where i.package_id=o.subject_id and i.member_id=o.owner_id))
      and (o.kind<>'free_credit_reminder' or o.dedupe_key=internal.free_credit_reminder_key(o.subject_id,o.owner_id))
      and (o.kind not in('staff_privacy_request','staff_appeal','staff_report') or internal.staff_email_due(o.kind,o.subject_id,o.owner_id))
      and (o.kind<>'sticker_renewal_reminder' or o.dedupe_key=internal.sticker_renewal_reminder_key(o.subject_id,o.owner_id)) then u.email end,
    -- A business check update (20261211133000): which badge, what happened,
    -- the booked time, and its business (none for a notice made before).
    'check_kind',bc.kind,'check_outcome',bn.outcome,'check_visit_at',bn.visit_at,'check_caller_phone',bn.caller_phone,
    'check_business_id',bc.business_id,'check_business_title',bp.title,
    'post_title',p.title,'post_id',p.id,'created_at',o.created_at,'notice_reason',case when o.kind='account_warning' then (select r.reason from private.frontend_report_action_receipts r join private.frontend_account_warnings w on w.receipt_id=r.id where r.id=o.subject_id and w.account_id=o.owner_id) end,
    'deletes_at',p.deletes_at,
    'holds_slot',case when p.id is not null then exists(select 1 from private.post_activations a where a.post_id=p.id and a.released_at is null) end,
    'trial_ends_at',tr.ends_at,
    'trial_funds_post',case when tr.id is not null then exists(select 1 from private.post_activations a
      join private.posts fp on fp.id=a.post_id where a.entitlement_id=tr.id and a.released_at is null and fp.status='live') end,
    -- The renewal reminder: when the slot ends, and whether more than one of
    -- the member's slots ends unrenewed within 7 days ("Renew all").
    'slot_ends_at',sg.ends_at,
    'renewal_kind',case when sg.package_id is not null then 'package' when sg.id is not null then 'individual' end,
    'slot_renew_all',case when sg.id is not null and sg.package_id is null then (select count(*)>1 from private.entitlements x
      where x.owner_id=o.owner_id and x.status='active' and x.ends_at<=statement_timestamp()+interval '7 days'
        and internal.slot_renewal_due(x.id,o.owner_id)) end,
    -- The term-ending notice: when the term ends, what it is, whether the
    -- member can sign in now (not while banned or suspended) and, for an
    -- Individual slot, whether the Multi-listing package its post moves into
    -- when it ends (internal.slot_package_now) runs past that end.
    'term_ends_at',tg.ends_at,
    'term_has_access',case when tg.id is not null then exists(select 1 from private.current_account_access a where a.id=o.owner_id) end,
    'term_kind',case when tg.id is null then null when tg.package_id is not null then 'package'
      when exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code)) then 'individual'
      else 'other' end,
    'term_package_continues',case when tg.id is not null and tg.package_id is null
      and exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code))
      then exists(select 1 from internal.slot_package_now(o.owner_id) n where n.ends_at>tg.ends_at) end,
    -- The free credit reminder: when the gift ends.
    'credit_ends_at',fc.ends_at,
    -- The staff deadline emails: the request type, appeal kind or report
    -- reason, the report's severity, when it was received and its deadline
    -- (an appeal 3 and a report 2 business days after it was received).
    'staff_item_type',case o.kind when 'staff_privacy_request' then sp.type when 'staff_appeal' then sa.kind
      when 'staff_report' then coalesce(sr.frontend_reason,sr.category) end,
    'staff_severity',sr.severity,
    'staff_received_at',coalesce(sp.received_at,sa.created_at,sr.created_at),
    'staff_due_at',case o.kind when 'staff_privacy_request' then sp.effective_due_at
      when 'staff_appeal' then internal.staff_due_after(sa.created_at,3)
      when 'staff_report' then internal.staff_due_after(sr.created_at,2) end,
    -- The sticker renewal reminder: which sticker, when it ends and its
    -- business (the email links to that business's verification page).
    'sticker_kind',sc.kind,
    'sticker_expires_at',sc.expires_at,
    'sticker_business_id',sc.business_id,
    -- The package team invitation (B4): who invited the member.
    'team_owner_name',case when o.kind='package_team_invite' then coalesce((select internal.profile_public_name(pr.display_name)
      from private.slot_packages k join private.profiles pr on pr.account_id=k.owner_id where k.id=o.subject_id),'A member') end,
    -- The organisation emails: which organisation, the decision and the
    -- organisation's reason, the "member until" date, and whether a sponsored
    -- place ended (its post stays live to the end of its 30 days).
    'organisation_name',coalesce(oa_org.name,of_org.name,rg.name),
    'organisation_slug',coalesce(oa_org.slug,of_org.slug,rg_org.slug),
    'organisation_decision',coalesce(oa.status,rg.status),
    'organisation_reason',case when o.kind='organisation_application_decided' then oa.decision_note
      when o.kind='organisation_registration_decided' then rg.decision_reason
      when o.kind='organisation_membership_ended' and o.dedupe_key not like 'organisation_place_ended:%' then ofx.revoke_reason end,
    'member_until',ofx.member_until,
    'organisation_place_ended',case when o.kind='organisation_membership_ended' then o.dedupe_key like 'organisation_place_ended:%' end)
    order by o.created_at,o.id),'[]'::jsonb)
    into result from claimed o left join auth.users u on u.id=o.owner_id
    left join private.enquiries e on o.kind='enquiry_received' and e.id=o.subject_id
    left join private.posts p on o.kind not in('staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite',
        'organisation_application_received','organisation_application_decided','organisation_membership_ended',
        'organisation_membership_ending','organisation_registration_decided')
      and p.id=case when o.kind='enquiry_received' then e.post_id else o.subject_id end
    left join private.entitlements tr on o.kind='trial_started' and tr.id=o.subject_id and tr.source='intro_trial'
      and tr.owner_id=o.owner_id and tr.status='active'
    left join private.entitlements sg on o.kind='slot_renewal_reminder' and sg.id=o.subject_id and sg.owner_id=o.owner_id
    left join private.entitlements tg on o.kind='term_ending_notice' and tg.id=o.subject_id and tg.owner_id=o.owner_id
    left join private.entitlements fc on o.kind='free_credit_reminder' and fc.id=o.subject_id and fc.owner_id=o.owner_id
      and fc.source='free_credit'
    left join private.privacy_requests sp on o.kind='staff_privacy_request' and sp.id=o.subject_id
    left join private.frontend_appeals sa on o.kind='staff_appeal' and sa.id=o.subject_id
    left join private.reports sr on o.kind='staff_report' and sr.id=o.subject_id
    left join private.frontend_business_checks sc on o.kind='sticker_renewal_reminder' and sc.id=o.subject_id
      and sc.owner_id=o.owner_id and sc.kind in('cipc','seen')
    left join private.business_check_notices bn on o.kind='business_check_update' and bn.event_id=o.subject_id
    left join private.frontend_business_checks bc on bc.id=bn.check_id and bc.owner_id=o.owner_id
    left join private.posts bp on bp.id=bc.business_id
    left join private.organisation_applications oa on o.kind in('organisation_application_received','organisation_application_decided')
      and oa.id=o.subject_id
    left join private.organisations oa_org on oa_org.id=oa.organisation_id
    left join private.organisation_affiliations ofx on o.kind in('organisation_membership_ended','organisation_membership_ending')
      and ofx.id=o.subject_id
    left join private.organisations of_org on of_org.id=ofx.organisation_id
    left join private.organisation_registrations rg on o.kind='organisation_registration_decided' and rg.id=o.subject_id
    left join private.organisations rg_org on rg_org.id=rg.organisation_id;
  return result;
end;
$function$;

-- A CIPC batch must leave appointments available for individual claims.
CREATE OR REPLACE FUNCTION internal.claim_frontend_staff_items(p_queue text, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid;items jsonb:='[]'::jsonb;answer jsonb;r record;
begin
  if p_queue is null or p_queue not in('content','reports','kyc','business_kyc') or p_limit is null or p_limit not between 1 and 25 then
    raise exception 'bounded staff queue required' using errcode='22023';end if;
  if p_queue in('content','reports') then
    items:=internal.claim_queue_items(p_queue,p_limit);
  else
    actor:=internal.staff_actor('case:claim');
    -- Lock each subject before its evidence case, as the native claim command
    -- does. A busy candidate is skipped; no failed mutation is replayed.
    for r in select c.id,c.subject_id from private.evidence_cases c
      left join private.verification_current_submissions v on v.case_id=c.id
      left join private.verification_identity_submissions s on s.id=v.submission_id and s.case_version=c.version
      where c.status='open' and c.kind=case p_queue when 'kyc' then 'kyc' else 'business' end and c.subject_id<>actor
      and (c.claimed_by is null or c.claim_expires_at<=clock_timestamp())
      and ((c.kind='kyc' and s.id is not null) or (c.kind='business' and ((exists(select 1 from private.frontend_cipc_reviews d join private.frontend_business_checks x on x.id=d.check_id
      where d.check_id=c.id and d.submitted_at is not null and x.status='pending')
     or (not exists(select 1 from private.frontend_cipc_reviews d where d.check_id=c.id)
       and exists(select 1 from private.evidence_artifacts a where a.case_id=c.id and a.purpose='registration' and a.state='clean'))))))
      order by coalesce(s.risk_score,0) desc,coalesce(s.created_at,c.created_at),c.id limit p_limit*2
    loop
      if not pg_try_advisory_xact_lock(hashtextextended(r.subject_id::text,2408)) then continue;end if;
      begin answer:=internal.claim_evidence_case(r.id);
      exception when sqlstate 'PT409' or sqlstate '22023' then continue;end;
      items:=items||jsonb_build_array(answer);
      exit when jsonb_array_length(items)>=p_limit;
    end loop;
    perform internal.staff_actor('case:claim');
  end if;
  return jsonb_build_object('items',items,'lease_minutes',case when p_queue in('content','reports') then 15 else 30 end);
end$function$;

notify pgrst,'reload schema';
commit;
