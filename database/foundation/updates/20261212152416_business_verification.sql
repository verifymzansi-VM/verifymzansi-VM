-- Business applications, account registrations and one-hour appointments.
begin;

-- The private bucket cleanup worker already claims retain_until, honours
-- holds and retries failed deletes. Never move an earlier deadline forward.
create or replace function internal.limit_business_upload() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.purpose in ('registration','business_reply_attachment','business_visit_photo')
    and exists(select 1 from private.evidence_cases c where c.id=new.case_id and c.kind='business') then
    new.retain_until:=least(new.retain_until,new.created_at+interval '30 days');
  end if;
  return new;
end$$;
revoke all on function internal.limit_business_upload() from public,anon,authenticated,service_role;
create trigger limit_business_upload before insert or update of retain_until on private.evidence_artifacts
  for each row execute function internal.limit_business_upload();
update private.evidence_artifacts a set retain_until=a.created_at+interval '30 days'
where a.state not in ('deleted','cleanup_required') and a.purpose in ('registration','business_reply_attachment','business_visit_photo')
  and exists(select 1 from private.evidence_cases c where c.id=a.case_id and c.kind='business')
  and (a.retain_until is null or a.retain_until>a.created_at+interval '30 days');

-- IDs have no extracted text or ID number. Only a receipt and a file role.
create table private.cipc_identity_files (
  check_id uuid not null references private.frontend_cipc_reviews(check_id) on delete cascade,
  artifact_id uuid primary key references private.evidence_artifacts(id) on delete cascade,
  kind text not null check(kind in ('applicant_id','director_id')),
  mime text not null check(mime in ('image/jpeg','image/png','image/webp','application/pdf')),
  content_digest text not null check(content_digest ~ '^[0-9a-f]{64}$'),
  unique(check_id,kind), unique(check_id,content_digest)
);
alter table private.cipc_identity_files enable row level security;
revoke all on private.cipc_identity_files from public,anon,authenticated,service_role;

create or replace view private.frontend_business_seen_files with (security_invoker=true) as
select artifact_id,check_id,content_digest,mime,'visit_photo'::text as kind from private.frontend_business_seen_photos
union all select f.artifact_id,f.check_id,f.content_digest,f.mime,'message_attachment' from private.frontend_business_reply_files f
  join private.frontend_business_check_messages m on m.attachment_file_id=f.artifact_id and m.check_id=f.check_id
union all select d.artifact_id,d.check_id,d.content_digest,'application/pdf',d.source from private.frontend_cipc_documents d where d.recorded_at is not null
union all select artifact_id,check_id,content_digest,mime,kind from private.cipc_identity_files;
revoke all on private.frontend_business_seen_files from public,anon,authenticated,service_role;

create or replace function internal.reserve_cipc_identity(p_case uuid,p_kind text,p_digest text,p_mime text) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$

declare actor uuid:=internal.price_draft_actor(); x private.frontend_business_checks; d private.frontend_cipc_reviews;
  f private.cipc_identity_files; a private.evidence_artifacts;
begin
  x:=internal.lock_frontend_cipc_case(p_case);
  if x.owner_id<>actor or x.kind<>'cipc' or not internal.frontend_business_identity_reviewed(actor)
    then raise exception 'current applicant required' using errcode='42501'; end if;
  select * into strict d from private.frontend_cipc_reviews where check_id=x.id;
  if d.submitted_at is not null or (p_kind='director_id' and d.route<>'representative')
    or exists(select 1 from private.frontend_cipc_documents where check_id=x.id and content_digest=p_digest)
    then raise exception 'check the application and ID files' using errcode='PT409'; end if;
  select * into f from private.cipc_identity_files where check_id=x.id and kind=p_kind;
  if found then
    select * into strict a from private.evidence_artifacts where id=f.artifact_id;
    if f.content_digest<>p_digest or f.mime<>p_mime or a.state not in ('intent','clean') then
      raise exception 'ID upload changed' using errcode='PT409';
    end if;
  else
    insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
      values(x.id,actor,'registration','evidence/'||x.id||'/'||gen_random_uuid()) returning * into a;
    insert into private.cipc_identity_files(check_id,artifact_id,kind,mime,content_digest) values(x.id,a.id,p_kind,p_mime,p_digest);
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('case_id',x.id,'artifact_id',a.id,'owner_id',actor,'completed',a.state='clean');
end
$$;
revoke all on function internal.reserve_cipc_identity(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function internal.reserve_cipc_identity(uuid,text,text,text) to authenticated;

create or replace function api.reserve_cipc_identity(p_case uuid,p_kind text,p_digest text,p_mime text) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
select internal.reserve_cipc_identity(p_case,p_kind,p_digest,p_mime);
$$;
revoke all on function api.reserve_cipc_identity(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function api.reserve_cipc_identity(uuid,text,text,text) to authenticated;

create or replace function internal.cipc_files_ready(p_case uuid) returns boolean
language sql stable set search_path = pg_catalog as $$
  select exists(
    select 1 from private.frontend_cipc_reviews r
    join private.frontend_cipc_documents d on d.artifact_id=r.owner_file and d.check_id=r.check_id and d.source='owner_upload'
    join private.evidence_artifacts a on a.id=d.artifact_id and a.case_id=r.check_id and a.state='clean'
      and a.content_sha256=d.content_digest and a.retain_until>statement_timestamp()
    where r.check_id=p_case and d.recorded_at is not null
      and coalesce(d.summary->>'registrationNumber',r.registration_number)=r.registration_number
      and (select count(*) from private.cipc_identity_files f join private.evidence_artifacts i on i.id=f.artifact_id
        where f.check_id=r.check_id and i.case_id=r.check_id and i.state='clean' and i.content_sha256=f.content_digest
          and i.content_sha256<>d.content_digest and i.retain_until>statement_timestamp()
          and (f.kind='applicant_id' or r.route='representative'))=case when r.route='representative' then 2 else 1 end
  );
$$;
revoke all on function internal.cipc_files_ready(uuid) from public,anon,authenticated,service_role;

-- Drop parsed personal details as soon as the cleanup worker takes a file.
create or replace function internal.scrub_business_upload() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.purpose='registration' and new.state='cleanup_required' and old.state<>new.state then
    delete from private.frontend_cipc_documents where artifact_id=new.id;
    delete from private.cipc_identity_files where artifact_id=new.id;
  end if;
  return new;
end$$;
revoke all on function internal.scrub_business_upload() from public,anon,authenticated,service_role;
create trigger scrub_business_upload after update of state on private.evidence_artifacts
  for each row execute function internal.scrub_business_upload();

-- Only the current independent company decision survives loss of a post.
-- A removed decision must never uncover an older approval.
create table private.account_companies (
  owner_id uuid not null references auth.users(id) on delete cascade,
  registration_number text not null,
  check_id uuid not null unique,
  business_id uuid not null,
  registered_name text not null,
  accepted_role text not null,
  position_title text,
  decided_at timestamptz not null,
  expires_at timestamptz not null,
  primary key(owner_id,registration_number)
);
alter table private.account_companies enable row level security;
create index account_companies_registration on private.account_companies(registration_number);
revoke all on private.account_companies from public,anon,authenticated,service_role;

insert into private.account_companies
select distinct on (owner_id,registration_number) owner_id,registration_number,id,business_id,registered_name,accepted_role,position_title,decided_at,expires_at
from private.frontend_cipc_latest_result where kind='cipc' and status='approved' and expires_at>statement_timestamp()
  and registered_name is not null and accepted_role is not null
  and not exists(select 1 from private.account_closures ac where ac.user_id=owner_id)
order by owner_id,registration_number,decided_at desc,id desc;

create or replace function internal.clear_company_links() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  delete from private.account_companies where owner_id=new.user_id;
  delete from private.visit_alerts where owner_id=new.user_id;
  return new;
end$$;
revoke all on function internal.clear_company_links() from public,anon,authenticated,service_role;
create trigger clear_company_links after insert on private.account_closures for each row execute function internal.clear_company_links();

create or replace view private.current_account_companies with (security_invoker=true) as
select a.*,r.registered_office from private.account_companies a
  left join private.frontend_cipc_reviews r on r.check_id=a.check_id
  where a.expires_at>statement_timestamp() and internal.frontend_business_identity_reviewed(a.owner_id)
    and exists(select 1 from private.current_account_access u where u.id=a.owner_id);
revoke all on private.current_account_companies from public,anon,authenticated,service_role;

create or replace view private.frontend_current_cipc_stickers with (security_invoker=true) as
select x.id,x.business_id,x.owner_id,x.kind,x.registration_number,a.registered_name,a.accepted_role,a.position_title,
  a.registered_office,x.display_full_office,x.decided_at,a.expires_at,x.linked_business_id
from private.frontend_cipc_latest_result x join private.current_account_companies a
  on a.owner_id=x.owner_id and a.registration_number=x.registration_number
where x.status='approved' and (x.kind='cipc_link' or x.expires_at>statement_timestamp());
revoke all on private.frontend_current_cipc_stickers from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.decide_frontend_cipc(p_case uuid, p_expected timestamp with time zone, p_action text, p_generation text, p_nonce uuid, p_note text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_confirmed boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('verification:decide_routine');x private.frontend_business_checks;c private.evidence_cases;
  d private.frontend_cipc_reviews;doc private.frontend_cipc_documents;root private.current_account_companies;exception_row private.frontend_cipc_exceptions;
  now_at timestamptz;new_status text;note_text text;name text;role_text text;position_text text;office jsonb;expiry timestamptz;
begin
  if p_action is null or p_action not in('approve','reject','request_info','propose_exception','confirm_exception','withdraw_exception')
    or (p_reason is not null and p_reason !~ '^[a-z0-9_]{1,80}$')
    then raise exception 'valid CIPC decision required' using errcode='22023';end if;
  if nullif(btrim(p_note),'') is not null then note_text:=internal.privacy_text(p_note,1,1000);end if;
  x:=internal.lock_frontend_cipc_case(p_case);actor:=internal.staff_actor('verification:decide_routine');now_at:=clock_timestamp();
  if actor=x.owner_id then raise exception 'independent reviewer required' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.status<>'pending' then raise exception 'represented CIPC case changed' using errcode='PT409';end if;
  select * into c from private.evidence_cases where id=x.id;
  perform internal.assert_evidence_claim(c,actor,p_generation,p_nonce);
  select * into d from private.frontend_cipc_reviews where check_id=x.id for update;
  if d.submitted_at is null then raise exception 'owner intake is not yet confirmed' using errcode='PT409';end if;
  if p_action='withdraw_exception' then
    select * into exception_row from private.frontend_cipc_exceptions where check_id=x.id for update;
    if not found or exception_row.confirmed_at is not null then raise exception 'no current exception proposal' using errcode='PT409';end if;
    if exception_row.proposed_by<>actor then perform internal.staff_actor('decision:approve');end if;
    delete from private.frontend_cipc_exceptions where check_id=x.id;
    update private.frontend_business_checks set updated_at=now_at where id=x.id;
    update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
    return jsonb_build_object('caseId',x.id,'status','pending');
  end if;
  if p_action='request_info' then
    note_text:=internal.privacy_text(p_note,1,1000);
    insert into private.frontend_business_check_messages(check_id,author_id,author_role,body) values(x.id,actor,'staff',note_text);
    update private.frontend_business_checks set status='info_requested',updated_at=now_at where id=x.id;
    update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
    perform internal.staff_actor('verification:decide_routine');return jsonb_build_object('caseId',x.id,'status','info_requested');
  end if;
  if p_action in('approve','propose_exception','confirm_exception') then
    if p_action in ('approve','confirm_exception') and x.kind<>'cipc_link' and p_confirmed is distinct from true
      then raise exception 'confirm the official review findings' using errcode='22023';end if;
    if p_action<>'approve' and (x.kind<>'cipc' or d.route<>'director')
      then raise exception 'director name exception is unavailable for this case' using errcode='PT409';end if;
    perform pg_advisory_xact_lock(hashtextextended(d.registration_number,6509));
    if not internal.frontend_business_identity_reviewed(x.owner_id) or not exists(select 1 from private.current_account_access a where a.id=x.owner_id)
      then raise exception 'current reviewed owner required' using errcode='PT409';end if;
    if exists(select 1 from private.account_companies s where s.registration_number=d.registration_number and s.owner_id<>x.owner_id and s.expires_at>statement_timestamp())
      then raise exception 'another owner already has this registration' using errcode='PT409';end if;
    if x.kind='cipc_link' then
      select * into root from private.current_account_companies s where s.owner_id=x.owner_id
        and s.registration_number=d.registration_number;
      if not found then raise exception 'source CIPC sticker changed or expired' using errcode='PT409';end if;
      name:=root.registered_name;role_text:=root.accepted_role;position_text:=root.position_title;office:=root.registered_office;expiry:=root.expires_at;
    else
      if x.created_at+interval '30 days'<=now_at or not internal.cipc_files_ready(x.id) then raise exception 'current applicant documents required' using errcode='PT409';end if;
      -- The reviewer must have fetched each current file under this claim.
      -- A case summary logs several IDs together and cannot satisfy this check.
      if exists(select 1 from private.frontend_business_seen_files f where f.check_id=x.id
        and (f.artifact_id in (d.owner_file,d.official_file) or f.kind in ('applicant_id','director_id'))
        and not exists(select 1 from private.evidence_access_log l where l.case_id=x.id and l.staff_id=actor
          and l.claim_generation=c.claim_generation and l.artifact_ids=array[f.artifact_id]))
        then raise exception 'review each current document' using errcode='PT409';end if;
      select e.* into doc from private.frontend_cipc_documents e join private.evidence_artifacts a on a.id=e.artifact_id
        where e.artifact_id=d.official_file and e.check_id=x.id and e.source='admin_copy' and e.actor_id<>x.owner_id
          and e.recorded_at is not null and a.state='clean' and a.content_sha256=e.content_digest
          and (a.retain_until is null or a.retain_until>now_at);
      if not found or doc.summary->>'registrationNumber' is distinct from d.registration_number
        or lower(btrim(doc.summary->>'enterpriseStatus')) is distinct from 'in business'
        then raise exception 'a matching current official CIPC copy showing In Business is required' using errcode='PT409';end if;
      name:=internal.privacy_text(doc.summary->>'registeredName',2,250);
      office:=coalesce(d.office_override,nullif(doc.summary->'registeredOffice','null'::jsonb));
      if p_action='propose_exception' then
        note_text:=internal.privacy_text(p_note,10,1000);
        if not internal.frontend_cipc_legal_name_match(x.owner_id,doc.summary)
          then raise exception 'the official copy must uniquely match the verified owner name' using errcode='PT409';end if;
        if exists(select 1 from private.frontend_cipc_exceptions e where e.check_id=x.id and e.official_file=doc.artifact_id)
          then raise exception 'an exception is already waiting for review' using errcode='PT409';end if;
        insert into private.frontend_cipc_exceptions(check_id,official_file,proposed_by,reason)
          values(x.id,doc.artifact_id,actor,note_text)
          on conflict(check_id) do update set official_file=excluded.official_file,proposed_by=excluded.proposed_by,
            reason=excluded.reason,proposed_at=now_at,confirmed_by=null,confirmed_at=null;
        update private.frontend_business_checks set updated_at=now_at where id=x.id;
        update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
        perform internal.staff_actor('verification:decide_routine');return jsonb_build_object('caseId',x.id,'status','pending');
      end if;
      if p_action='confirm_exception' then
        perform internal.staff_actor('decision:approve');
        select * into exception_row from private.frontend_cipc_exceptions where check_id=x.id and official_file=doc.artifact_id and confirmed_at is null for update;
        if not found or not internal.frontend_cipc_legal_name_match(x.owner_id,doc.summary)
          then raise exception 'represented exception or evidence changed' using errcode='PT409';end if;
        if exception_row.proposed_by=actor then raise exception 'a different senior reviewer must confirm' using errcode='42501';end if;
        update private.frontend_cipc_exceptions set confirmed_by=actor,confirmed_at=now_at where check_id=x.id;
      end if;
      if d.route='representative' then
        if d.representative_verified_at is null or not d.domain_confirmed or not d.callback_confirmed
          then raise exception 'work email and independent callback required' using errcode='PT409';end if;
        role_text:='representative';position_text:=d.representative_position;
      else
        if p_action<>'confirm_exception' and (doc.owner_match_fingerprint is null or not exists(select 1 from private.accepted_identity_facts f
          where f.owner_id=x.owner_id and f.identity_hmac=doc.owner_match_fingerprint and f.revoked_at is null)
          ) then raise exception 'reviewed owner does not match a director on the official copy' using errcode='PT409';end if;
        role_text:=case when doc.owner_match_position ilike '%member%' then 'member' else 'director' end;
        position_text:=doc.owner_match_position;
      end if;
      expiry:=now_at+interval '365 days';
    end if;
    update private.frontend_cipc_reviews set registered_name=name,accepted_role=role_text,position_title=position_text,registered_office=office where check_id=x.id;
    if x.kind='cipc' and d.use_registered_office then perform internal.apply_frontend_registered_office(x.business_id,x.owner_id,office);end if;
    if x.kind='cipc' then
      insert into private.account_companies(owner_id,registration_number,check_id,business_id,registered_name,accepted_role,position_title,decided_at,expires_at)
        values(x.owner_id,d.registration_number,x.id,x.business_id,name,role_text,position_text,now_at,expiry)
      on conflict(owner_id,registration_number) do update set check_id=excluded.check_id,business_id=excluded.business_id,
        registered_name=excluded.registered_name,accepted_role=excluded.accepted_role,position_title=excluded.position_title,
        decided_at=excluded.decided_at,expires_at=excluded.expires_at;
    end if;
    new_status:='approved';
  else new_status:='rejected';end if;
  update private.frontend_business_checks set status=new_status,review_note=note_text,reviewed_by=actor,reason_code=p_reason,
    decided_at=now_at,updated_at=now_at,expires_at=expiry where id=x.id;
  update private.evidence_cases set status='decided',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
  update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),now_at+interval '30 days')
    where case_id=x.id and state='clean';
  perform internal.staff_actor('verification:decide_routine');
  return jsonb_build_object('caseId',x.id,'status',new_status);
end$function$;
alter function internal.decide_frontend_cipc(uuid,timestamp with time zone,text,text,uuid,text,text,boolean) owner to postgres;
revoke all on function internal.decide_frontend_cipc(uuid,timestamp with time zone,text,text,uuid,text,text,boolean) from public;
grant execute on function internal.decide_frontend_cipc(uuid,timestamp with time zone,text,text,uuid,text,text,boolean) to authenticated;

CREATE OR REPLACE FUNCTION internal.revoke_frontend_cipc(p_case uuid, p_expected timestamp with time zone, p_note text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('decision:approve');subject uuid;x private.frontend_business_checks;now_at timestamptz;note_text text;
begin
  note_text:=internal.privacy_text(p_note,5,1000);
  if p_reason is null or p_reason !~ '^[a-z0-9_]{1,80}$' then raise exception 'a reason for revocation is required' using errcode='22023';end if;
  select owner_id into subject from private.frontend_business_checks where id=p_case and kind in('cipc','cipc_link');
  if subject is null then raise exception 'CIPC case unavailable' using errcode='PT404';end if;
  perform internal.lock_verification_subject(subject);actor:=internal.staff_actor('decision:approve');
  if actor=subject then raise exception 'independent revocation required' using errcode='42501';end if;
  select * into x from private.frontend_business_checks where id=p_case for update;
  if not found or x.status<>'approved' or x.updated_at is distinct from p_expected then raise exception 'represented CIPC case changed' using errcode='PT409';end if;
  delete from private.account_companies a where a.owner_id=subject and (a.check_id=x.id
    or (x.kind='cipc_link' and not exists(select 1 from private.frontend_business_checks root where root.id=a.check_id)
      and exists(select 1 from private.frontend_cipc_reviews r where r.check_id=x.id and r.registration_number=a.registration_number)));
  now_at:=clock_timestamp();
  update private.frontend_business_checks set status='withdrawn',expires_at=null,revoked_at=now_at,review_note=note_text,reason_code=p_reason,updated_at=now_at where id=x.id;
  insert into private.frontend_business_check_messages(check_id,author_id,author_role,body) values(x.id,actor,'staff',note_text);
  perform internal.staff_actor('decision:approve');return jsonb_build_object('caseId',x.id,'status','withdrawn');
end$function$;
alter function internal.revoke_frontend_cipc(uuid,timestamp with time zone,text,text) owner to postgres;
revoke all on function internal.revoke_frontend_cipc(uuid,timestamp with time zone,text,text) from public;
grant execute on function internal.revoke_frontend_cipc(uuid,timestamp with time zone,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_frontend_cipc_case(p_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');x private.frontend_business_checks;c private.evidence_cases;
  d private.frontend_cipc_reviews;owner_doc private.frontend_cipc_documents;official_doc private.frontend_cipc_documents;
  root private.current_account_companies;exception_row private.frontend_cipc_exceptions;permitted boolean;
  result jsonb;missing text[]:='{}';hard text[]:='{}';ids uuid[];role_text text;position_text text;company_name text;
begin
  select * into x from private.frontend_business_checks where id=p_case and kind in('cipc','cipc_link');
  if not found then return null;end if;
  perform internal.lock_verification_subject(x.owner_id);
  select * into x from private.frontend_business_checks where id=p_case and kind in('cipc','cipc_link');
  if not found then return null;end if;
  select * into d from private.frontend_cipc_reviews where check_id=x.id and submitted_at is not null;
  if not found then return null;end if;
  select * into c from private.evidence_cases where id=x.id;
  permitted:=actor<>x.owner_id and coalesce(actor=x.reviewed_by and internal.business_check_reread_open(x.decided_at) or (c.status='open' and c.claimed_by=actor and c.claim_expires_at>clock_timestamp()),false);
  if permitted then
    perform internal.staff_actor('evidence:view');
    select * into exception_row from private.frontend_cipc_exceptions where check_id=x.id and official_file=d.official_file;
    select coalesce(array_agg(e.artifact_id),'{}') into ids from private.frontend_business_seen_files e join private.evidence_artifacts a on a.id=e.artifact_id
      where e.check_id=x.id and (e.artifact_id in(d.owner_file,d.official_file) or e.kind in ('applicant_id','director_id'))
        and a.case_id=x.id and a.content_sha256=e.content_digest and a.state='clean' and (a.retain_until is null or a.retain_until>clock_timestamp());
    select * into owner_doc from private.frontend_cipc_documents where artifact_id=d.owner_file and artifact_id=any(ids);
    select * into official_doc from private.frontend_cipc_documents where artifact_id=d.official_file and artifact_id=any(ids);
    insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
      values(actor,c.id,'routine_review',c.version,c.claim_generation,ids);
    if x.kind='cipc_link' then
      select * into root from private.current_account_companies s where s.owner_id=x.owner_id and s.registration_number=d.registration_number;
      if not found then hard:=array_append(hard,'This registration is no longer verified on the account.');end if;
      company_name:=root.registered_name;role_text:=root.accepted_role;position_text:=root.position_title;
    else
      if x.created_at+interval '30 days'<=clock_timestamp() or not internal.cipc_files_ready(x.id) then
        hard:=array_append(hard,'Missing, expired or mismatched documents. Ask for a fresh application.');
      end if;
      if official_doc.artifact_id is null or not (official_doc.artifact_id=any(ids)) then
        hard:=array_append(hard,'Attach the current copy you fetched from CIPC.');
      elsif official_doc.summary->>'registrationNumber' is distinct from d.registration_number then
        hard:=array_append(hard,'The official copy is for a different registration number.');
      elsif lower(btrim(official_doc.summary->>'enterpriseStatus')) is distinct from 'in business' then
        hard:=array_append(hard,'The official register must show the company as In Business.');
      end if;
      company_name:=official_doc.summary->>'registeredName';
      if d.route='representative' then
        if d.representative_verified_at is null or not d.domain_confirmed or not d.callback_confirmed then
          hard:=array_append(hard,'Confirm the representative by work email and independent callback.');
        end if;
        role_text:='representative';position_text:=d.representative_position;
      elsif official_doc.owner_match_fingerprint is null or not exists(select 1 from private.accepted_identity_facts f
        where f.owner_id=x.owner_id and f.identity_hmac=official_doc.owner_match_fingerprint and f.revoked_at is null) then
        if internal.frontend_cipc_legal_name_match(x.owner_id,official_doc.summary) then
          missing:=array_append(missing,'The official copy does not include a matching ID. A second reviewer must confirm the unique legal name.');
        else hard:=array_append(hard,'The current owner does not match a director on the official copy.');end if;
      else
        role_text:=case when official_doc.owner_match_position ilike '%member%' then 'member' else 'director' end;
        position_text:=official_doc.owner_match_position;
      end if;
    end if;
    if exists(select 1 from private.account_companies s where s.registration_number=d.registration_number and s.owner_id<>x.owner_id and s.expires_at>statement_timestamp())
      then hard:=array_append(hard,'Another owner already holds this registration.');end if;
    if not internal.frontend_business_identity_reviewed(x.owner_id) then hard:=array_append(hard,'The owner needs a current ID review.');end if;
  else hard:=array_append(hard,'Claim this case to inspect the private review details.');end if;
  missing:=hard||missing;
  select jsonb_build_object('id',x.id,'ownerId',x.owner_id,'kind',x.kind,'route',d.route,'status',case when x.revoked_at is not null then 'revoked' else x.status end,
    'registrationNumber',d.registration_number,'createdAt',x.created_at,'updatedAt',x.updated_at,'decidedAt',x.decided_at,'expiresAt',x.expires_at,
    'reasonCode',x.reason_code,'reviewNote',case when permitted then x.review_note end,
    'business',jsonb_build_object('id',p.id,'business_name',p.title,'slug',s.slug,'status',p.status,'location_city',city.label,'location_province',prov.label),
    'owner',jsonb_build_object('bio',case when permitted then pr.bio end,'joinedAt',case when permitted then pr.created_at end,
      'displayName',internal.profile_public_name(pr.display_name),'legalName',case when permitted then nullif(concat_ws(' ',pr.legal_first_name,pr.legal_last_name),'') end,
      'idReviewed',internal.frontend_business_identity_reviewed(x.owner_id)),
    'parsed',owner_doc.summary,'official',official_doc.summary,
    'office',case when permitted then coalesce(d.office_override,d.registered_office,nullif(official_doc.summary->'registeredOffice','null'::jsonb),nullif(owner_doc.summary->'registeredOffice','null'::jsonb)) end,
    'representative',case when permitted and d.route='representative' then jsonb_build_object('email',d.representative_email,'position',d.representative_position,
      'emailVerifiedAt',d.representative_verified_at,'domainConfirmed',d.domain_confirmed,'callback',d.callback_record,
      'confirmed',d.representative_verified_at is not null and d.domain_confirmed and d.callback_confirmed) end,
    'exception',case when exception_row.check_id is not null then jsonb_build_object('proposedBy',exception_row.proposed_by,'confirmedBy',exception_row.confirmed_by,'reason',exception_row.reason) end,
    'evidence',jsonb_build_object('ready',cardinality(missing)=0,'missing',missing,'unwaivable',hard,'role',role_text,'position',position_text,'registeredName',company_name),
    'files',case when permitted then coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',e.kind,'content_type',e.mime,
      'size_bytes',a.size_bytes,'created_at',a.created_at,'quarantined',false,'purged_at',a.deleted_at) order by a.created_at,a.id)
      from private.evidence_artifacts a join private.frontend_business_seen_files e on e.artifact_id=a.id where a.id=any(ids)),'[]'::jsonb) else '[]'::jsonb end,
    'messages',case when permitted then coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'author_id',m.author_id,
      'author_role',m.author_role,'body',m.body,'created_at',m.created_at,'attachment_file_id',case when m.attachment_file_id=any(ids) then m.attachment_file_id end)
      order by m.created_at,m.id) from (select * from private.frontend_business_check_messages where check_id=x.id order by created_at desc,id desc limit 100)m),'[]'::jsonb) else '[]'::jsonb end,
    'accessLog',case when permitted then coalesce((select jsonb_agg(jsonb_build_object('actor_id',a.staff_id,'action',a.purpose,'created_at',a.accessed_at) order by a.accessed_at desc)
      from (select * from private.evidence_access_log where case_id=x.id order by accessed_at desc limit 10)a),'[]'::jsonb) else '[]'::jsonb end)
  into result from private.posts p left join private.post_slugs s on s.post_id=p.id left join private.profiles pr on pr.account_id=x.owner_id
    left join private.cities city on city.id=p.city_id left join private.provinces prov on prov.id=p.province_id
    where p.id=x.business_id and p.owner_id=x.owner_id;
  perform internal.staff_actor('queue:view');return result;
end$function$;
alter function internal.get_frontend_cipc_case(uuid) owner to postgres;
revoke all on function internal.get_frontend_cipc_case(uuid) from public;
grant execute on function internal.get_frontend_cipc_case(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.request_frontend_cipc_recheck(p_business uuid, p_source uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();prior private.frontend_cipc_latest_result;source private.current_account_companies;
  case_id uuid;kind text;registration text;review_route text;parent uuid;root uuid;
begin
  perform internal.lock_verification_subject(actor);actor:=internal.price_draft_actor();
  if not internal.frontend_business_identity_reviewed(actor) then raise exception 'reviewed owner identity required' using errcode='42501';end if;
  perform 1 from private.posts p where p.id=p_business and p.owner_id=actor and p.kind='business' and p.edit_of is null
    and p.status not in('archived','sold') for update;
  if not found then raise exception 'business unavailable' using errcode='PT404';end if;
  if exists(select 1 from private.frontend_business_checks x where x.business_id=p_business and x.kind in('cipc','cipc_link')
    and x.status in('pending','info_requested')) then raise exception 'this business already has a CIPC check in review' using errcode='PT409';end if;
  if p_source is null then
    select * into prior from private.frontend_cipc_latest_result where business_id=p_business and owner_id=actor;
    if not found or prior.kind<>'cipc' or prior.status<>'approved' then raise exception 'no independent CIPC sticker to renew' using errcode='PT409';end if;
    if prior.expires_at>clock_timestamp()+interval '60 days' then raise exception 'renewal opens 60 days before expiry' using errcode='PT409';end if;
    kind:='cipc';registration:=prior.registration_number;review_route:=prior.route;parent:=prior.id;
  else
    if p_source=p_business then raise exception 'choose another verified profile' using errcode='22023';end if;
    select * into source from private.current_account_companies where owner_id=actor and (check_id=p_source or business_id=p_source)
      order by (check_id=p_source) desc,decided_at desc limit 1;
    if not found or exists(select 1 from private.frontend_current_cipc_stickers s where s.business_id=p_business and s.registration_number=source.registration_number)
      then raise exception 'choose a different verified company on this account' using errcode='PT409';end if;
    select id into root from private.posts where id=source.business_id and owner_id=actor;
    select id into parent from private.frontend_business_checks where id=source.check_id;
    kind:='cipc_link';registration:=source.registration_number;review_route:='director';
  end if;
  insert into private.evidence_cases(subject_id,kind) values(actor,'business') returning id into case_id;
  insert into private.frontend_business_checks(id,business_id,owner_id,kind) values(case_id,p_business,actor,kind);
  insert into private.frontend_cipc_reviews(check_id,registration_number,route,submitted_at,prior_check,linked_business_id,renewal,display_full_office)
    values(case_id,registration,review_route,clock_timestamp(),parent,root,p_source is null,coalesce(prior.display_full_office,false));
  perform internal.price_draft_actor();return jsonb_build_object('caseId',case_id,'status','pending');
end$function$;
alter function internal.request_frontend_cipc_recheck(uuid,uuid) owner to postgres;
revoke all on function internal.request_frontend_cipc_recheck(uuid,uuid) from public;
grant execute on function internal.request_frontend_cipc_recheck(uuid,uuid) to authenticated;

-- Bookings use canonical UTC timestamps. South Africa is UTC+02.
alter table private.frontend_business_checks add column proposed_for timestamptz, add column proposed_by uuid references auth.users(id) on delete set null;
create index business_proposals_by on private.frontend_business_checks(proposed_by);
create index business_appointments on private.frontend_business_checks(assigned_to,scheduled_for) where status in ('pending','info_requested');
create table private.visit_cities (
  city_id text primary key references private.cities(id),
  changed_by uuid references auth.users(id) on delete set null,
  opened_at timestamptz not null default clock_timestamp()
);
create index visit_cities_staff on private.visit_cities(changed_by);
create table private.visit_alerts (
  business_id uuid primary key references private.posts(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  city_id text not null references private.cities(id)
);
create index visit_alerts_owner on private.visit_alerts(owner_id);
create index visit_alerts_city on private.visit_alerts(city_id);
alter table private.visit_cities enable row level security;
alter table private.visit_alerts enable row level security;
revoke all on private.visit_cities,private.visit_alerts from public,anon,authenticated,service_role;

create or replace function internal.validate_seen_hour(t timestamptz) returns void
language plpgsql set search_path = pg_catalog as $$
begin
  if t is null or not isfinite(t) or t<=clock_timestamp() or t>clock_timestamp()+interval '30 days'
    or t<>date_trunc('hour',t) or extract(hour from t at time zone 'Africa/Johannesburg') not between 10 and 16
    then raise exception 'choose a future working hour' using errcode='22023';end if;
end$$;
revoke all on function internal.validate_seen_hour(timestamptz) from public,anon,authenticated,service_role;

create or replace function internal.check_seen_conflict(x private.frontend_business_checks, verifier uuid, t timestamptz)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  perform internal.validate_seen_hour(t);
  perform pg_advisory_xact_lock(hashtextextended(verifier::text,9325));
  if exists(select 1 from private.frontend_business_checks b where b.id<>x.id and b.kind='seen'
    and b.status in ('pending','info_requested') and (b.assigned_to=verifier or b.owner_id=x.owner_id)
    and b.scheduled_for>t-interval '1 hour' and b.scheduled_for<t+interval '1 hour')
    then raise exception 'appointment conflict' using errcode='PT409';end if;
end$$;
revoke all on function internal.check_seen_conflict(private.frontend_business_checks,uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function internal.set_visit_alert(p_business uuid,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$

declare actor uuid:=internal.price_draft_actor(); city text;
begin
  perform internal.lock_verification_subject(actor);
  select city_id into city from private.posts where id=p_business and owner_id=actor and kind='business'
    and edit_of is null and status not in('archived','sold') for update;
  if city is null or p_enabled is null then raise exception 'business city required' using errcode='PT404'; end if;
  perform pg_advisory_xact_lock(hashtextextended(city,9254));
  delete from private.visit_alerts where business_id=p_business;
  if p_enabled then
    if exists(select 1 from private.visit_cities where city_id=city) then raise exception 'visits available' using errcode='PT409';end if;
    insert into private.visit_alerts values(p_business,actor,city);
  end if;
  return jsonb_build_object('ok',true);
end
$$;
revoke all on function internal.set_visit_alert(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function internal.set_visit_alert(uuid,boolean) to authenticated;

create or replace function api.set_visit_alert(p_business uuid,p_enabled boolean) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
select internal.set_visit_alert(p_business,p_enabled);
$$;
revoke all on function api.set_visit_alert(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function api.set_visit_alert(uuid,boolean) to authenticated;

create or replace function internal.set_visit_coverage(p_city text,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$

declare actor uuid:=internal.staff_actor('decision:approve'); recipient record;
begin
  if p_enabled is null or not exists(select 1 from private.cities where id=p_city)
    then raise exception 'choose a city' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_city,9254));
  if p_enabled then
    insert into private.visit_cities(city_id,changed_by) values(p_city,actor) on conflict do nothing;
    for recipient in delete from private.visit_alerts where city_id=p_city returning * loop
      if exists(select 1 from private.posts p join private.current_account_access a on a.id=p.owner_id
          where p.id=recipient.business_id and p.owner_id=recipient.owner_id and p.city_id=p_city and p.status not in('archived','sold')) then
        insert into private.notifications(account_id,kind,subject_id,post_id)
          values(recipient.owner_id,'business_check_update',recipient.business_id,recipient.business_id);
        perform internal.signal_owner_inbox(recipient.owner_id);
      end if;
    end loop;
  else
    delete from private.visit_cities where city_id=p_city;
  end if;
  perform internal.staff_actor('decision:approve');
  return jsonb_build_object('ok',true);
end
$$;
revoke all on function internal.set_visit_coverage(text,boolean) from public,anon,authenticated,service_role;
grant execute on function internal.set_visit_coverage(text,boolean) to authenticated;

create or replace function api.set_visit_coverage(p_city text,p_enabled boolean) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
select internal.set_visit_coverage(p_city,p_enabled);
$$;
revoke all on function api.set_visit_coverage(text,boolean) from public,anon,authenticated,service_role;
grant execute on function api.set_visit_coverage(text,boolean) to authenticated;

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
    'visit_available',coalesce(n.kind='business_check_update' and n.subject_id=n.post_id,false),'check_kind',c.kind,'check_outcome',b.outcome,'check_visit_at',b.visit_at,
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
alter function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) owner to postgres;
revoke all on function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) from public;
grant execute on function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) to authenticated;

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
    from labelled x where x.tab=p_tab or (p_tab<>'decided' and x.tab<>'decided' and x.mine)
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
alter function internal.get_frontend_business_review_queue(text) owner to postgres;
revoke all on function internal.get_frontend_business_review_queue(text) from public;
grant execute on function internal.get_frontend_business_review_queue(text) to authenticated;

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
  select * into post from private.posts p where p.id=p_business and p.owner_id=actor and p.kind='business'
    and p.edit_of is null and p.status not in('archived','sold') for update;
  if not found then raise exception 'business unavailable for this member' using errcode='PT404';end if;
  if not internal.frontend_business_identity_reviewed(actor) then raise exception 'reviewed owner identity required' using errcode='42501';end if;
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
  insert into private.evidence_cases(subject_id,kind) values(actor,'business') returning id into requested;
  insert into private.frontend_business_checks(id,business_id,owner_id,kind,seen_method,visit_address,available_slots,screenshots_consent_at,created_at,updated_at)
    values(requested,post.id,actor,'seen',p_method,address,slots,now_at,now_at,now_at);
  perform internal.price_draft_actor();
  return jsonb_build_object('caseId',requested,'status','pending');
end$function$;
alter function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) owner to postgres;
revoke all on function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) from public;
grant execute on function internal.request_frontend_business_seen(uuid,text,text[],boolean,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.schedule_frontend_seen_check(p_case uuid, p_expected timestamp with time zone, p_scheduled timestamp with time zone, p_generation text DEFAULT NULL::text, p_nonce uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('case:claim');x private.frontend_business_checks;c private.evidence_cases;now_at timestamptz;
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
  if x.scheduled_for is null and x.available_slots=array[to_char(p_scheduled at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')] then
    update private.frontend_business_checks set assigned_to=actor,scheduled_for=p_scheduled,proposed_for=null,proposed_by=null,updated_at=now_at where id=x.id;
  else
    if x.scheduled_for=p_scheduled or x.proposed_for=p_scheduled then raise exception 'choose another hour' using errcode='PT409';end if;
    update private.frontend_business_checks set proposed_by=actor,proposed_for=p_scheduled,updated_at=now_at where id=x.id;
    insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
      values(x.id,actor,'staff','Can you make a one-hour check on '||to_char(p_scheduled at time zone 'Africa/Johannesburg','DD Mon YYYY at HH24:MI')||' SAST? Open the booking to respond.');
  end if;
  perform internal.staff_actor('case:claim');
  return jsonb_build_object('ok',true,'updatedAt',now_at);
end$function$;
alter function internal.schedule_frontend_seen_check(uuid,timestamp with time zone,timestamp with time zone,text,uuid) owner to postgres;
revoke all on function internal.schedule_frontend_seen_check(uuid,timestamp with time zone,timestamp with time zone,text,uuid) from public;
grant execute on function internal.schedule_frontend_seen_check(uuid,timestamp with time zone,timestamp with time zone,text,uuid) to authenticated;

create or replace function internal.answer_seen_proposal(p_business uuid,p_case uuid,p_expected timestamptz,p_accept boolean) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$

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
  end if;
  update private.frontend_business_checks set proposed_for=null,proposed_by=null,updated_at=clock_timestamp(),
    scheduled_for=case when p_accept then x.proposed_for else x.scheduled_for end,
    assigned_to=case when p_accept then x.proposed_by else x.assigned_to end where id=x.id;
  insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
    values(x.id,actor,'owner',case when p_accept then 'I accepted the proposed time.' else 'I cannot make the proposed time. Please offer another hour.' end);
  return jsonb_build_object('ok',true);
end
$$;
revoke all on function internal.answer_seen_proposal(uuid,uuid,timestamptz,boolean) from public,anon,authenticated,service_role;
grant execute on function internal.answer_seen_proposal(uuid,uuid,timestamptz,boolean) to authenticated;

create or replace function api.answer_seen_proposal(p_business uuid,p_case uuid,p_expected timestamptz,p_accept boolean) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
select internal.answer_seen_proposal(p_business,p_case,p_expected,p_accept);
$$;
revoke all on function api.answer_seen_proposal(uuid,uuid,timestamptz,boolean) from public,anon,authenticated,service_role;
grant execute on function api.answer_seen_proposal(uuid,uuid,timestamptz,boolean) to authenticated;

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
    'owner',jsonb_build_object('displayName',internal.profile_public_name(pr.display_name),'legalName',case when private_read then nullif(concat_ws(' ',pr.legal_first_name,pr.legal_last_name),'') end,
      'idReviewed',internal.frontend_business_identity_reviewed(x.owner_id)),
    'seen',jsonb_build_object('method',x.seen_method,'address',case when private_read then x.visit_address end,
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
alter function internal.get_frontend_seen_case(uuid) owner to postgres;
revoke all on function internal.get_frontend_seen_case(uuid) from public;
grant execute on function internal.get_frontend_seen_case(uuid) to authenticated;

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
    'seenMethod',x.seen_method,'seenScheduledFor',x.scheduled_for,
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
    'available',v.city_id is not null,'alert',a.business_id is not null,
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

CREATE OR REPLACE FUNCTION internal.retention_verification(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare candidate record; numbers integer:=0; challenges integer; proofs integer; localities integer;
  acceptances integer; signup_acceptances integer; choice_events integer; histories integer:=0; cases uuid[];
  attempt_names integer; checks integer; ask_reasons integer; disclosures integer; mode_events integer; overdue integer;
  return_reasons integer; business_details integer:=0; business_checks integer:=0; business_check private.frontend_business_checks;
  changed boolean; clear_details boolean;
begin
  delete from private.account_companies where check_id in
    (select check_id from private.account_companies where expires_at<=statement_timestamp() order by expires_at limit p_limit);
  -- Close abandoned applications as well as partial uploads. The cleanup
  -- worker handles file deletion independently of this housekeeping run.
  for candidate in select x.id,x.owner_id from private.frontend_business_checks x
    where x.kind='cipc' and x.decided_at is null and x.created_at<=statement_timestamp()-interval '30 days'
      and not internal.evidence_fraud_held(x.id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.owner_id and h.released_at is null)
    order by x.created_at limit p_limit
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(candidate.owner_id::text,2408)) then continue;end if;
    if internal.evidence_fraud_held(candidate.id) or exists(select 1 from private.legal_holds where subject_id=candidate.owner_id and released_at is null) then continue;end if;
    update private.frontend_business_checks set status='rejected',reason_code='documents_expired',
      review_note='The 30-day review period ended. Please send a fresh application.',
      updated_at=statement_timestamp(),decided_at=statement_timestamp() where id=candidate.id and decided_at is null;
    if found then
      update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=candidate.id;
      update private.evidence_artifacts set retain_until=least(retain_until,statement_timestamp()) where case_id=candidate.id and state='clean';
      delete from private.frontend_cipc_documents where check_id=candidate.id;
    end if;
  end loop;
  -- The encrypted ID number goes with the selfie: once the selfie is deleted
  -- or due, unless its identity record is kept (internal.identity_record_kept).
  for candidate in
    select s.id,s.owner_id,s.case_id from private.verification_identity_submissions s
      join private.evidence_artifacts a on a.id=s.selfie_artifact_id
    where s.number_erased_at is null
      and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp())
      and not internal.identity_record_kept(s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.owner_id,s.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    update private.verification_identity_submissions
      set number_ciphertext=null,number_iv=null,number_tag=null,number_erased_at=statement_timestamp()
    where id=candidate.id and number_erased_at is null
      and exists(select 1 from private.evidence_artifacts a where a.id=selfie_artifact_id
        and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp()))
      and not internal.identity_record_kept(candidate.id)
      and not internal.evidence_fraud_held(candidate.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null);
    if found then numbers:=numbers+1; end if;
  end loop;

  -- A failed attempt keeps only its fingerprint: the names it was made with go
  -- once its ID number is erased.
  delete from private.identity_submission_names where submission_id in(select s.id
    from private.verification_identity_submissions s join private.identity_submission_names n on n.submission_id=s.id
    where s.number_erased_at is not null
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.number_erased_at,s.id limit p_limit);
  get diagnostics attempt_names=row_count;

  -- A check that did not lead to an accepted identity goes 7 days after it
  -- finished (the spending guard counts 7 days), once the partner's copy is
  -- deleted and no person is still to decide it, with its "ask a person"
  -- reason.
  delete from private.identity_checks where id in(select k.id from private.identity_checks k
    where k.status<>'started' and k.finished_at<statement_timestamp()-interval '7 days'
      and (k.session_id is null or k.provider_deleted_at is not null)
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=k.submission_id)
      and not internal.identity_submission_waiting(k.submission_id)
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by k.finished_at,k.id limit p_limit for update skip locked);
  get diagnostics checks=row_count;

  -- A closed account's "ask a person" reasons go with its selfie, 90 days
  -- after closure.
  update private.identity_checks set ask_reason=null where id in(select k.id from private.identity_checks k
    join private.account_closures x on x.user_id=k.owner_id
    where k.ask_reason is not null and x.evidence_delete_after<=statement_timestamp()
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by x.closed_at,k.id limit p_limit for update of k skip locked);
  get diagnostics ask_reasons=row_count;

  -- Revoked phone proofs go 30 days after revocation, except the numbers an
  -- account with an accepted identity had verified when it closed: those stay
  -- with its identity record for the five-year sweep below.
  delete from private.verification_phone_proofs where id in(select p.id from private.verification_phone_proofs p
    where p.revoked_at<statement_timestamp()-interval '30 days'
      and not (exists(select 1 from private.account_closures x where x.user_id=p.owner_id and p.revoked_at>=x.closed_at)
        and exists(select 1 from private.accepted_identity_facts f where f.owner_id=p.owner_id))
    order by p.revoked_at limit p_limit for update skip locked);
  get diagnostics proofs=row_count;
  delete from private.verification_phone_challenges where id in(select c.id from private.verification_phone_challenges c
    where c.expires_at<statement_timestamp()-interval '24 hours'
      and not exists(select 1 from private.verification_phone_proofs p where p.challenge_id=c.id)
    order by c.expires_at limit p_limit for update skip locked);
  get diagnostics challenges=row_count;

  -- Thirty days after closure: home area and the consent records go
  -- (posting-terms acceptances, the sign-up Terms acceptance and the
  -- communication choice history, together). Each batch takes the oldest
  -- closed accounts that still hold such rows, so the sweep never stalls on
  -- accounts already cleared.
  -- The place waits while a legal hold or a fraud hold is open; fraud hold
  -- writers take the account's lock, so it is checked again under it.
  localities:=0;
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=x.user_id and h.closed_at is null)
      and exists(select 1 from private.verification_localities l where l.owner_id=x.user_id)
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    delete from private.verification_localities l where l.owner_id=candidate.user_id
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null);
    if found then localities:=localities+1; end if;
  end loop;
  delete from private.posting_terms_acceptances where owner_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.posting_terms_acceptances a where a.owner_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics acceptances=row_count;
  delete from private.signup_terms_acceptances where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.signup_terms_acceptances a where a.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics signup_acceptances=row_count;
  delete from private.communication_choice_events where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.communication_choice_events e where e.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics choice_events=row_count;

  -- Reasons for returning an ID: 12 months after the return, unless a hold
  -- keeps them. Before the five-year sweep below: a kept return would stop
  -- its case from being deleted (the foreign key restricts).
  delete from private.verification_return_requests where id in(select r.id from private.verification_return_requests r
    join private.evidence_cases c on c.id=r.case_id
    where r.created_at<statement_timestamp()-interval '12 months'
      and not internal.evidence_fraud_held(r.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=c.subject_id and h.released_at is null)
    order by r.created_at limit p_limit for update of r skip locked);
  get diagnostics return_reasons=row_count;

  -- Business checks, as the Privacy page says. 30 days after the decision (a
  -- revocation is a later decision) the details go: the visit address, the
  -- visit report, photo locations, messages, the CIPC document records, the
  -- representative's email and the call notes. The sticker, its date and
  -- town, the outcome and the staff note stay. The check itself goes 12
  -- months after it ended (the sticker expired or was revoked, or the
  -- decision). A CIPC link sticker runs as long as its root business's
  -- sticker (frontend_current_cipc_stickers), so while it is the latest
  -- result of its business it ends when that root ends. Every reader shows
  -- the latest result of a business (approved or revoked, by decided_at then
  -- id; seen and CIPC apart), so results go oldest first: a result waits
  -- while an older one of the same business is left, and deleting one never
  -- changes what a business shows. The oldest is never kept waiting, and one
  -- that is not the latest ends at its own date, so every record goes. An
  -- open legal hold on the owner or fraud hold on the case keeps everything.
  -- A check never decided of an account closed over 30 days ago is withdrawn
  -- and its details cleared at once (222).
  for candidate in
    select x.id,x.owner_id from private.frontend_business_checks x
    where ((x.decided_at is null and exists(select 1 from private.account_closures c where c.user_id=x.owner_id
        and c.closed_at<statement_timestamp()-interval '30 days'))
      or (x.decided_at is not null
      and (greatest(coalesce(x.revoked_at,x.expires_at,x.decided_at),case when x.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=x.business_id and l.id=x.id and l.status='approved') end)<statement_timestamp()-interval '12 months'
          and (not (x.status='approved' or x.revoked_at is not null)
            or not exists(select 1 from private.frontend_business_checks o where o.business_id=x.business_id
              and (o.kind='seen')=(x.kind='seen') and (o.status='approved' or o.revoked_at is not null)
              and (o.decided_at,o.id)<(x.decided_at,x.id)))
        or (coalesce(x.revoked_at,x.decided_at)<statement_timestamp()-interval '30 days'
          and (x.visit_address is not null or x.visit_report is not null
            or exists(select 1 from private.frontend_business_seen_photos p where p.check_id=x.id
              and (p.latitude is not null or p.longitude is not null))
            or exists(select 1 from private.frontend_business_check_messages m where m.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_documents d where d.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_reviews r where r.check_id=x.id
              and (r.representative_email is not null or r.callback_record is not null)))))))
      and not internal.evidence_fraud_held(x.id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.owner_id and h.released_at is null)
    order by x.decided_at,x.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    -- Revocations and hold writers take the same lock: read the check and the
    -- holds again under it.
    select * into business_check from private.frontend_business_checks x where x.id=candidate.id;
    if not found or internal.evidence_fraud_held(candidate.id)
      or exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null) then continue; end if;
    clear_details:=false;
    if business_check.decided_at is null then
      if not exists(select 1 from private.account_closures c where c.user_id=candidate.owner_id
          and c.closed_at<statement_timestamp()-interval '30 days') then continue; end if;
      update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1
        where id=candidate.id and status='open';
      update private.frontend_business_checks set status='withdrawn',decided_at=statement_timestamp(),updated_at=statement_timestamp()
        where id=candidate.id and decided_at is null;
      update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),statement_timestamp())
        where case_id=candidate.id and state='clean';
      clear_details:=true;
    elsif greatest(coalesce(business_check.revoked_at,business_check.expires_at,business_check.decided_at),
        case when business_check.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=business_check.business_id and l.id=business_check.id and l.status='approved') end)
        <statement_timestamp()-interval '12 months'
      and (not (business_check.status='approved' or business_check.revoked_at is not null)
        or not exists(select 1 from private.frontend_business_checks o where o.business_id=business_check.business_id
          and (o.kind='seen')=(business_check.kind='seen') and (o.status='approved' or o.revoked_at is not null)
          and (o.decided_at,o.id)<(business_check.decided_at,business_check.id))) then
      delete from private.frontend_business_checks where id=candidate.id;
      business_checks:=business_checks+1;
    else
      clear_details:=coalesce(business_check.revoked_at,business_check.decided_at)<statement_timestamp()-interval '30 days';
    end if;
    if clear_details then
      update private.frontend_business_checks set visit_address=null,visit_report=null
        where id=candidate.id and (visit_address is not null or visit_report is not null);
      changed:=found;
      update private.frontend_business_seen_photos set latitude=null,longitude=null
        where check_id=candidate.id and (latitude is not null or longitude is not null);
      changed:=changed or found;
      delete from private.frontend_business_check_messages where check_id=candidate.id;
      changed:=changed or found;
      delete from private.frontend_cipc_documents where check_id=candidate.id;
      changed:=changed or found;
      update private.frontend_cipc_reviews set representative_email=null,callback_record=null
        where check_id=candidate.id and (representative_email is not null or callback_record is not null);
      if changed or found then business_details:=business_details+1; end if;
    end if;
  end loop;

  -- Five years after closure: the verification history of the account, once
  -- every file is deleted, no ban still depends on it and the partner holds
  -- no copy of its checks.
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '5 years'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_artifacts a where a.owner_id=x.user_id and a.state<>'deleted')
      and not exists(select 1 from private.identity_checks k where k.owner_id=x.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      and not exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=x.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id)))
      and (exists(select 1 from private.evidence_cases c where c.subject_id=x.user_id
          and not exists(select 1 from private.decisions d where d.case_id=c.id and d.status='approved' and d.action='restrict_account'))
        or exists(select 1 from private.verification_phone_challenges p where p.owner_id=x.user_id))
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    -- Candidate discovery may precede other subjects' work in this batch.
    -- Recheck preservation rules under the same lock used by hold writers.
    if exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      or exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null)
      or exists(select 1 from private.evidence_artifacts a where a.owner_id=candidate.user_id and a.state<>'deleted')
      or exists(select 1 from private.identity_checks k where k.owner_id=candidate.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      or exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=candidate.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id))) then continue; end if;
    select coalesce(array_agg(c.id),'{}') into cases from private.evidence_cases c where c.subject_id=candidate.user_id;
    delete from private.identity_submission_names where owner_id=candidate.user_id;
    delete from private.verification_current_submissions where case_id=any(cases);
    delete from private.identity_review_proposals where submission_id in(select s.id from private.verification_identity_submissions s
      where s.owner_id=candidate.user_id) or decision_id in(select d.id from private.decisions d where d.case_id=any(cases));
    delete from private.identity_ban_proposal_requests where owner_id=candidate.user_id;
    delete from private.accepted_identity_facts where owner_id=candidate.user_id;
    delete from private.decisions where case_id=any(cases) and not (status='approved' and action='restrict_account');
    delete from private.evidence_access_log where case_id=any(cases);
    delete from private.evidence_fraud_holds where case_id=any(cases);
    delete from private.verification_identity_submissions where owner_id=candidate.user_id;
    delete from private.evidence_artifacts where owner_id=candidate.user_id;
    delete from private.verification_return_requests where case_id=any(cases);
    delete from private.evidence_cases c where c.id=any(cases) and not exists(select 1 from private.decisions d where d.case_id=c.id);
    delete from private.verification_phone_proofs where owner_id=candidate.user_id;
    delete from private.verification_phone_challenges where owner_id=candidate.user_id;
    delete from private.legal_holds where subject_id=candidate.user_id and released_at is not null;
    histories:=histories+1;
  end loop;

  -- Authority-request logs: deleted 5 years after the search once every
  -- named account is gone and none has an open legal hold (a search that
  -- named nobody: 5 years after the search). An account is gone when it
  -- closed more than 5 years ago, or when its Auth user no longer exists and
  -- no erasure record is left either (the erasure record, kept 5 years after
  -- the erasure, otherwise dates the closure).
  delete from private.identity_disclosures where id in(select d.id from private.identity_disclosures d
    where d.opened_at<statement_timestamp()-interval '5 years'
      and coalesce((select bool_and((exists(select 1 from private.account_closures x where x.user_id=a.id
            and x.closed_at<statement_timestamp()-interval '5 years')
          or exists(select 1 from private.account_erasures e where e.user_id=a.id
            and e.closed_at<statement_timestamp()-interval '5 years')
          or (not exists(select 1 from auth.users u where u.id=a.id)
            and not exists(select 1 from private.account_erasures e where e.user_id=a.id)))
          and not exists(select 1 from private.legal_holds h where h.subject_id=a.id and h.released_at is null))
        from unnest(d.subject_ids) a(id)),true)
    order by d.opened_at,d.id limit p_limit for update skip locked);
  get diagnostics disclosures=row_count;
  -- The automatic ID check setting's change log: 5 years.
  delete from private.identity_check_mode_events where id in(select e.id from private.identity_check_mode_events e
    where e.changed_at<statement_timestamp()-interval '5 years'
    order by e.changed_at,e.id limit p_limit for update skip locked);
  get diagnostics mode_events=row_count;
  -- Overdue partner deletions (holds excepted): a stalled or failing deletion
  -- job shows here. Counted from dates the deletion job does not move (each
  -- claim pushes provider_delete_due 5 minutes ahead): a day after the 30
  -- days from the acceptance, otherwise 32 days after the check finished;
  -- and only while the deletion is due (a claim's lease is at most 5 minutes
  -- ahead) or, after an acceptance, never scheduled. A check waiting for a
  -- person has no due date and is not counted.
  select count(*) into overdue from private.identity_checks k
    cross join lateral (select max(f.reviewed_at) as accepted_at from private.accepted_identity_facts f
      where f.submission_id=k.submission_id) f
    where k.session_id is not null and k.provider_deleted_at is null
      and (k.provider_delete_due<=statement_timestamp()+interval '5 minutes'
        or (k.provider_delete_due is null and f.accepted_at is not null))
      and coalesce(f.accepted_at+interval '31 days',k.finished_at+interval '32 days')<statement_timestamp()
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
      and not internal.evidence_fraud_held(k.case_id);

  return jsonb_build_object('identity_numbers_erased',numbers,'phone_proofs',proofs,'phone_challenges',challenges,
    'closed_account_localities',localities,'closed_account_terms_acceptances',acceptances,
    'closed_account_signup_terms',signup_acceptances,'closed_account_communication_choices',choice_events,
    'closed_account_verification_histories',histories,'failed_attempt_names',attempt_names,
    'identity_checks',checks,'closed_account_ask_reasons',ask_reasons,'identity_disclosures',disclosures,
    'identity_check_mode_events',mode_events,'overdue_partner_deletions',overdue,'return_reasons',return_reasons,
    'business_check_details',business_details,'business_checks',business_checks);
end;
$function$;
alter function internal.retention_verification(integer) owner to postgres;
revoke all on function internal.retention_verification(integer) from public;

CREATE OR REPLACE FUNCTION internal.report_frontend_seen_check(p_case uuid, p_expected timestamp with time zone, p_report jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('case:claim');x private.frontend_business_checks;now_at timestamptz;products text;notes text;
begin
  x:=internal.lock_frontend_seen_case(p_case);actor:=internal.staff_actor('case:claim');now_at:=clock_timestamp();
  if x.assigned_to is distinct from actor or x.owner_id=actor then raise exception 'assigned verifier required' using errcode='42501';end if;
  if x.scheduled_for is null or x.updated_at is distinct from p_expected or x.visit_report is not null then raise exception 'business check changed' using errcode='PT409';end if;
  if p_report is null or jsonb_typeof(p_report)<>'object' or octet_length(p_report::text)>8000
    or exists(select 1 from jsonb_object_keys(p_report) k where k not in('outcome','identityConfirmed','signage','productsSeen','premisesType','notes','city'))
    or coalesce(p_report->>'outcome','') not in('seen','not_confirmed')
    or coalesce(p_report->>'premisesType','') not in('shop','home_based','market_stall','mobile_service','online_with_stock','office')
    or jsonb_typeof(p_report->'identityConfirmed') is distinct from 'boolean' or jsonb_typeof(p_report->'signage') is distinct from 'boolean'
    then raise exception 'valid business visit report required' using errcode='22023';end if;
  products:=internal.privacy_text(p_report->>'productsSeen',3,500);
  if nullif(p_report->>'notes','') is not null then notes:=internal.privacy_text(p_report->>'notes',1,1000);end if;
  if p_report->>'outcome'='seen' and (select count(*) from private.frontend_business_seen_photos p join private.evidence_artifacts a on a.id=p.artifact_id
    where p.check_id=x.id and p.verifier_id=actor and a.state='clean' and a.retain_until>now_at and p.content_digest=a.content_sha256)<3
    then raise exception 'three distinct confirmed photographs required' using errcode='PT409';end if;
  update private.frontend_business_checks set proposed_for=null,proposed_by=null,visit_report=jsonb_build_object('outcome',p_report->>'outcome','identityConfirmed',p_report->'identityConfirmed',
    'signage',p_report->'signage','productsSeen',products,'premisesType',p_report->>'premisesType','notes',notes,
    'city',case when p_report->>'city' is not null then internal.privacy_text(p_report->>'city',1,80) end),
    report_by=actor,report_at=now_at,updated_at=now_at where id=x.id;
  update private.evidence_cases set claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=x.id;
  perform internal.staff_actor('case:claim');
  return jsonb_build_object('ok',true,'updatedAt',now_at);
end$function$;
alter function internal.report_frontend_seen_check(uuid,timestamp with time zone,jsonb) owner to postgres;
revoke all on function internal.report_frontend_seen_check(uuid,timestamp with time zone,jsonb) from public;
grant execute on function internal.report_frontend_seen_check(uuid,timestamp with time zone,jsonb) to authenticated;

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
      or (select count(*) from private.frontend_business_seen_photos p join private.evidence_artifacts a on a.id=p.artifact_id
        where p.check_id=x.id and p.verifier_id=x.report_by and a.state='clean' and a.retain_until>now_at and a.content_sha256=p.content_digest)<3
      then raise exception 'confirmed identity and three current photographs required' using errcode='PT409';end if;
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
alter function internal.decide_frontend_seen_check(uuid,timestamp with time zone,text,text,uuid,text,text) owner to postgres;
revoke all on function internal.decide_frontend_seen_check(uuid,timestamp with time zone,text,text,uuid,text,text) from public;
grant execute on function internal.decide_frontend_seen_check(uuid,timestamp with time zone,text,text,uuid,text,text) to authenticated;

commit;
