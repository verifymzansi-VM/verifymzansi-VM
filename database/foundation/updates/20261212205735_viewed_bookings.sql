-- A viewing is independent of company registration. A business can be
-- republished by the same owner. Item approval is always post-specific.
begin;
-- Expand before the website deploys. Existing response shapes stay unchanged.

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

-- Count each eligible verifier once. Requests hold their hour immediately.
-- A proposal also reserves the verifier until it is answered or replaced.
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

notify pgrst,'reload schema';
commit;
