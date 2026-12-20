-- Fully automatic sessions use a Didit decision receipt. They never need
-- storage keys, staff evidence or a recoverable copy of the ID number.
begin;
alter table private.identity_checks add column provider_only boolean not null default false;
update private.identity_checks set provider_only=true where status='started'
  and exists(select from private.identity_check_settings where id and mode='automatic');
alter table private.identity_checks drop constraint identity_checks_submission_check,
  add constraint identity_checks_submission_check check (
    (submission_id is not null) = (status in ('approved','with_staff') or (status='declined' and not provider_only))
    and (not provider_only or (status<>'with_staff' and asked_at is null)));

alter table private.verification_identity_submissions
  alter column id_artifact_id drop not null, alter column selfie_artifact_id drop not null,
  drop constraint verification_identity_submissions_recipe_check,
  add constraint verification_identity_submissions_recipe_check check (
    (recipe='manual-id-selfie-v1' and id_artifact_id is not null and selfie_artifact_id is not null)
    or (recipe='didit-decision-v1' and id_artifact_id is null and selfie_artifact_id is null
      and number_erased_at is not null and risk_score<=50));


CREATE OR REPLACE FUNCTION internal.identity_check_route(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s private.identity_check_settings; fallback text;
begin
  select x.* into s from private.identity_check_settings x where x.id;
  if not found or s.mode='manual' then
    return jsonb_build_object('route','manual','reason','mode'); end if;
  fallback:=case when s.mode='automatic' then 'automatic' else 'manual' end;
  if s.paused_until>clock_timestamp() then
    return jsonb_build_object('route',fallback,'reason','paused'); end if;
  -- Spending guard: 3 checks per member in 7 days, 60 a day site-wide. A check
  -- that could not start (unavailable) is not counted.
  if (select count(*) from private.identity_checks k where k.owner_id=p_owner and k.status<>'unavailable'
      and k.created_at>clock_timestamp()-interval '7 days')>=3
    or (select count(*) from private.identity_checks k where k.status<>'unavailable'
      and k.created_at>clock_timestamp()-interval '1 day')>=60 then
    return jsonb_build_object('route',fallback,'reason','limit'); end if;
  return jsonb_build_object('route','automatic','reason',null);
end$function$;
alter function internal.identity_check_route(uuid) owner to postgres;
revoke all on function internal.identity_check_route(uuid) from public;

CREATE OR REPLACE FUNCTION internal.start_my_identity_check(p_consent_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); k private.identity_checks; opened jsonb; route jsonb; now_at timestamptz;
begin
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  now_at:=clock_timestamp();
  select x.* into k from private.identity_checks x where x.owner_id=actor and x.status='started' for update;
  if found then
    if k.expires_at>now_at then
      return jsonb_build_object('check_id',k.id,'session_id',k.session_id,'session_url',k.session_url,'created',false); end if;
    update private.identity_checks set status='not_finished',finished_at=now_at,
      provider_delete_due=case when session_id is not null then now_at end where id=k.id;
  end if;
  if exists(select 1 from private.identity_checks x where x.owner_id=actor and internal.identity_check_with_person(x)) then
    raise exception 'a person is checking your identity' using errcode='PT409',detail='identity_check_with_person'; end if;
  if not exists(select 1 from private.verification_phone_proofs p where p.owner_id=actor and p.revoked_at is null) then
    raise exception 'verified phone required' using errcode='PT409',detail='verified_phone_required'; end if;
  if not exists(select 1 from private.profiles p where p.account_id=actor
      and p.legal_first_name is not null and p.legal_last_name is not null) then
    raise exception 'legal name required' using errcode='PT409',detail='legal_name_required'; end if;
  opened:=internal.open_verification_case();
  if (opened->>'read_only')::boolean then
    raise exception 'identity is accepted or under independent review' using errcode='PT409'; end if;
  -- One start at a time site-wide, so the daily count holds exactly.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity_check_start',0));
  route:=internal.identity_check_route(actor);
  if route->>'reason'='limit' then
    raise exception 'automatic identity check limit reached' using errcode='PT409',detail='identity_check_limit';
  elsif route->>'reason'='paused' then
    raise exception 'automatic identity checks are paused' using errcode='PT409',detail='identity_check_paused';
  elsif route->>'route'<>'automatic' then
    raise exception 'automatic identity checks are off' using errcode='PT409',detail='identity_check_mode'; end if;
  now_at:=clock_timestamp();
  -- The trigger identity_check_consent_required refuses a missing or old
  -- consent version (PT409, detail identity_check_consent_required).
  insert into private.identity_checks(owner_id,case_id,created_at,expires_at,start_first_name,start_last_name,
      consent_version,consented_at,provider_only)
    select actor,(opened->>'case_id')::uuid,now_at,now_at+interval '24 hours',p.legal_first_name,p.legal_last_name,
      p_consent_version,now_at,(select mode='automatic' from private.identity_check_settings where id)
      from private.profiles p where p.account_id=actor returning * into strict k;
  perform internal.price_draft_actor();
  return jsonb_build_object('check_id',k.id,'session_id',null,'session_url',null,'created',true);
end$function$;
alter function internal.start_my_identity_check(text) owner to postgres;
revoke all on function internal.start_my_identity_check(text) from public;
grant execute on function internal.start_my_identity_check(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.begin_identity_check_evidence(p_check uuid, p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare k private.identity_checks; subject uuid; id_art private.evidence_artifacts; selfie_art private.evidence_artifacts;
begin
  if p_check is null or p_session_id is null then raise exception 'identity check session required' using errcode='22023'; end if;
  select x.owner_id into subject from private.identity_checks x where x.id=p_check;
  if not found then raise exception 'unfinished identity check required' using errcode='PT409'; end if;
  perform internal.lock_verification_subject(subject);
  select x.* into k from private.identity_checks x where x.id=p_check for update;
  if k.status<>'started' or k.session_id is distinct from p_session_id then
    raise exception 'unfinished identity check required' using errcode='PT409'; end if;
  if exists(select 1 from private.accepted_identity_facts f where f.owner_id=subject) then
    raise exception 'accepted identity requires authorised resubmission' using errcode='PT409'; end if;
  if exists(select 1 from private.decisions d where d.case_id=k.case_id and d.status='proposed'
      and d.action='approve_override' and d.payload ? 'identity_submission_id') then
    raise exception 'independent identity review is pending' using errcode='PT409'; end if;
  -- A check started in fully automatic mode stays private across mode changes.
  -- Also honour a switch to automatic before any evidence is reserved.
  if k.provider_only or exists(select from private.identity_check_settings where id and mode='automatic') then
    if not k.provider_only then
      update private.identity_checks set provider_only=true where id=k.id;
    end if;
    return jsonb_build_object('provider_only',true,
      'start',jsonb_build_object('first_name',k.start_first_name,'last_name',k.start_last_name));
  end if;
  select a.* into id_art from private.evidence_artifacts a where a.id=k.id_artifact_id and a.state='intent'
    and a.created_at>clock_timestamp()-interval '30 minutes';
  select a.* into selfie_art from private.evidence_artifacts a where a.id=k.selfie_artifact_id and a.state='intent'
    and a.created_at>clock_timestamp()-interval '30 minutes';
  if id_art.id is null or selfie_art.id is null then
    insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
      values(k.case_id,subject,'id_front','evidence/'||k.case_id||'/'||pg_catalog.gen_random_uuid()) returning * into id_art;
    insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
      values(k.case_id,subject,'selfie','evidence/'||k.case_id||'/'||pg_catalog.gen_random_uuid()) returning * into selfie_art;
    update private.identity_checks set id_artifact_id=id_art.id,selfie_artifact_id=selfie_art.id where id=k.id;
  end if;
  return jsonb_build_object('id_front',jsonb_build_object('artifact_id',id_art.id,'object_key',id_art.object_key),
    'selfie',jsonb_build_object('artifact_id',selfie_art.id,'object_key',selfie_art.object_key),
    'owner_id',k.owner_id,
    'start',jsonb_build_object('first_name',k.start_first_name,'last_name',k.start_last_name,
      'network_hash',k.network_hash,'device_kind',k.device_kind));
end$function$;
alter function internal.begin_identity_check_evidence(uuid,uuid) owner to postgres;
revoke all on function internal.begin_identity_check_evidence(uuid,uuid) from public;
grant execute on function internal.begin_identity_check_evidence(uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.verification_evidence_reviewed(p_submission uuid)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(select 1 from private.verification_identity_submissions s
    join private.identity_checks k on k.id=s.receipt_id and k.submission_id=s.id and k.case_id=s.case_id
    join private.accepted_identity_facts a on a.automatic_check_id=k.id and a.submission_id=s.id
    where s.id=p_submission and s.recipe='didit-decision-v1' and k.provider_only and k.status='approved'
      and k.owner_id=s.owner_id and a.owner_id=s.owner_id and a.identity_hmac=s.identity_hmac)
    or exists(select 1 from private.verification_identity_submissions s
    join private.evidence_artifacts i on i.id=s.id_artifact_id and i.owner_id=s.owner_id and i.case_id=s.case_id
    join private.evidence_artifacts f on f.id=s.selfie_artifact_id and f.owner_id=s.owner_id and f.case_id=s.case_id
    where s.id=p_submission and i.purpose='id_front' and f.purpose='selfie'
      and i.state in('clean','cleanup_required','deleted') and f.state in('clean','cleanup_required','deleted'));
$function$;
alter function internal.verification_evidence_reviewed(uuid) owner to postgres;
revoke all on function internal.verification_evidence_reviewed(uuid) from public;

CREATE OR REPLACE FUNCTION internal.accept_automatic_identity_submission(p_check uuid, p_submission uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s private.verification_identity_submissions; fact uuid;
begin
  select x.* into s from private.verification_identity_submissions x where x.id=p_submission;
  if not found or not exists(select 1 from private.evidence_cases c
      join private.verification_current_submissions v on v.case_id=c.id and v.submission_id=s.id
      where c.id=s.case_id and c.status='open' and c.version=s.case_version)
    or not (internal.verification_artifacts_ready(s.id)
      or (s.recipe='didit-decision-v1' and exists(select from private.identity_checks k
        where k.id=p_check and k.id=s.receipt_id and k.submission_id=s.id and k.owner_id=s.owner_id
          and k.case_id=s.case_id and k.provider_only and k.status='approved' and k.session_id is not null
          and cardinality(k.reasons)=0))) then
    raise exception 'reviewed submission changed' using errcode='PT409'; end if;
  insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by,automatic_check_id)
    values(s.owner_id,s.id,s.identity_hmac,null,p_check) returning id into fact;
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
    values('identity_accepted',fact,s.owner_id,'identity_accepted:'||fact);
  update private.evidence_cases set status='decided',version=version+1,claimed_by=null,claim_expires_at=null,claim_nonce=null
    where id=s.case_id and version<2147483647;
  if not found then raise exception 'case revision exhausted' using errcode='22023'; end if;
  return fact;
end$function$;
alter function internal.accept_automatic_identity_submission(uuid,uuid) owner to postgres;
revoke all on function internal.accept_automatic_identity_submission(uuid,uuid) from public;

CREATE OR REPLACE FUNCTION internal.complete_identity_check(p_check uuid, p_session_id uuid, p_outcome text, p_reasons text[] DEFAULT '{}'::text[], p_id_front jsonb DEFAULT NULL::jsonb, p_selfie jsonb DEFAULT NULL::jsonb, p_identity jsonb DEFAULT NULL::jsonb, p_names jsonb DEFAULT NULL::jsonb, p_risk_score integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare k private.identity_checks; subject uuid; done jsonb; submitted jsonb; s private.verification_identity_submissions;
  c private.evidence_cases; fp text; risk integer;
  setting_mode text; found_reasons text[]; now_at timestamptz;
begin
  if p_check is null or p_session_id is null or p_outcome is null
    or p_outcome not in('approved','declined','in_review','not_finished')
    or p_reasons is null
    or not (p_reasons <@ array['names_differ','document_not_accepted','id_number_invalid','under_18','session_moved']::text[]) then
    raise exception 'identity check result required' using errcode='22023'; end if;
  select x.owner_id into subject from private.identity_checks x where x.id=p_check;
  if not found then raise exception 'identity check unavailable' using errcode='PT409'; end if;
  perform internal.lock_verification_subject(subject);
  select x.* into k from private.identity_checks x where x.id=p_check for update;
  if k.session_id is distinct from p_session_id then
    raise exception 'identity check session changed' using errcode='PT409'; end if;
  if k.status<>'started' then
    return jsonb_build_object('status',k.status,'submission_id',k.submission_id,'reused',true); end if;
  if p_outcome='not_finished' and (p_id_front is not null or p_selfie is not null or p_identity is not null
    or p_names is not null or p_risk_score is not null) then
    raise exception 'unexpected evidence' using errcode='22023'; end if;
  now_at:=clock_timestamp();
  if p_outcome='not_finished' or k.expires_at<=now_at then
    update private.identity_checks set status='not_finished',finished_at=now_at,reasons=p_reasons,provider_delete_due=now_at
      where id=k.id;
    return jsonb_build_object('status','not_finished','submission_id',null);
  end if;
  if k.provider_only then
    if p_id_front is not null or p_selfie is not null or p_names is not null or p_risk_score is not null then
      raise exception 'unexpected local evidence' using errcode='22023'; end if;
    -- In Review is not a decision. A later delivery can still approve or decline.
    if p_outcome='in_review' then return jsonb_build_object('status','started','submission_id',null); end if;
    found_reasons:=array_remove(p_reasons,'session_moved');
    if p_outcome='declined' then
      found_reasons:=array_append(found_reasons,'provider_declined');
    elsif cardinality(found_reasons)=0 then
      fp:=p_identity->>'fingerprint';
      if jsonb_typeof(p_identity->'fingerprint') is distinct from 'string'
        or p_identity-'fingerprint'<>'{}'::jsonb or fp !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$' then
        raise exception 'identity fingerprint required' using errcode='22023'; end if;
      select e.* into c from private.evidence_cases e where e.id=k.case_id and e.subject_id=subject for update;
      if not found or c.kind<>'kyc' or c.status<>'open'
        or not exists(select from private.current_account_access a where a.id=subject)
        or not exists(select from private.verification_phone_proofs p where p.owner_id=subject and p.revoked_at is null)
        or exists(select from private.accepted_identity_facts f where f.owner_id=subject)
        or exists(select from private.decisions d where d.case_id=c.id and d.status='proposed')
        or exists(select from private.verification_current_submissions v where v.case_id=c.id
            and internal.identity_submission_waiting(v.submission_id)) then
        raise exception 'identity case changed' using errcode='PT409'; end if;
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(fp,2701));
      if not exists(select from private.profiles p where p.account_id=subject
          and p.legal_first_name=k.start_first_name and p.legal_last_name=k.start_last_name for share) then
        found_reasons:=array_append(found_reasons,'names_differ'); end if;
      if exists(select from private.banned_identities b where b.identity_hmac=fp and b.retain_until>clock_timestamp()) then
        found_reasons:=array_append(found_reasons,'banned'); end if;
      if exists(select from private.accepted_identity_facts f where f.identity_hmac=fp and f.revoked_at is null) then
        found_reasons:=array_append(found_reasons,'duplicate'); end if;
      -- Didit checks the images. Reuse the account and identity risk checks without photo hashes.
      risk:=(internal.assess_identity_upload(subject,fp,null,null)->>'risk_score')::integer;
      if risk>50 then found_reasons:=array_append(found_reasons,'high_risk'); end if;
    end if;
    if cardinality(found_reasons)>0 then
      update private.identity_checks set status='declined',finished_at=now_at,declined_at=now_at,
        reasons=found_reasons,provider_delete_due=now_at+interval '5 days' where id=k.id;
      return jsonb_build_object('status','declined','submission_id',null);
    end if;

    -- As for a staff submission, invalidate other pending subject decisions and
    -- snapshot the legal names. Only a one-way ID match code is retained.
    update private.evidence_cases set version=version+1
      where subject_id=subject and status='open' and kind in('kyc','business');
    insert into private.verification_identity_submissions(case_id,owner_id,case_version,identity_hmac,
      identity_key_id,encryption_key_id,number_erased_at,receipt_id,recipe,risk_score)
      values(c.id,subject,c.version+1,fp,'identity-match-v1','identity-number-v1',now_at,k.id,'didit-decision-v1',risk)
      returning * into s;
    insert into private.verification_current_submissions(case_id,submission_id) values(c.id,s.id)
      on conflict(case_id) do update set submission_id=excluded.submission_id;
    update private.identity_checks set status='approved',finished_at=now_at,submission_id=s.id where id=k.id;
    perform internal.accept_automatic_identity_submission(k.id,s.id);
    return jsonb_build_object('status','approved','submission_id',s.id);
  end if;
  if (p_outcome='not_finished') <> (p_id_front is null and p_selfie is null and p_identity is null and p_names is null and p_risk_score is null)
    or (p_outcome<>'not_finished' and (jsonb_typeof(p_id_front) is distinct from 'object' or jsonb_typeof(p_selfie) is distinct from 'object'
      or jsonb_typeof(p_names) is distinct from 'object' or p_names-array['first_name','last_name']<>'{}'::jsonb
      or jsonb_typeof(p_names->'first_name') is distinct from 'string' or jsonb_typeof(p_names->'last_name') is distinct from 'string'
      or jsonb_typeof(p_identity) is distinct from 'object' or p_identity-array['fingerprint','encrypted_number']<>'{}'::jsonb
      or not(p_identity ?& array['fingerprint','encrypted_number'])
      or p_id_front-array['stored_sha256','content_sha256','size']<>'{}'::jsonb
      or p_selfie-array['stored_sha256','content_sha256','size']<>'{}'::jsonb
      or jsonb_typeof(p_id_front->'size') is distinct from 'number' or jsonb_typeof(p_selfie->'size') is distinct from 'number')) then
    raise exception 'identity check evidence required' using errcode='22023'; end if;
  if k.id_artifact_id is null or k.selfie_artifact_id is null then
    raise exception 'identity check evidence was not reserved' using errcode='PT409'; end if;
  perform internal.complete_evidence_upload(k.id_artifact_id,p_id_front->>'stored_sha256',p_id_front->>'content_sha256',(p_id_front->>'size')::integer);
  done:=internal.complete_evidence_upload(k.selfie_artifact_id,p_selfie->>'stored_sha256',p_selfie->>'content_sha256',(p_selfie->>'size')::integer);
  submitted:=internal.register_identity_submission(k.case_id,(done->>'case_version')::integer,k.id_artifact_id,k.selfie_artifact_id,
    p_identity->>'fingerprint','identity-match-v1',p_identity->'encrypted_number',k.id,p_risk_score);
  select x.* into s from private.verification_identity_submissions x where x.id=(submitted->>'submission_id')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(s.identity_hmac,2701));
  select array_agg(r order by r) into found_reasons from (select distinct r from unnest(p_reasons
    ||case p_outcome when 'declined' then array['provider_declined'] when 'in_review' then array['provider_in_review'] else '{}'::text[] end
    ||case when exists(select 1 from private.identity_submission_names n where n.submission_id=s.id
      and n.legal_first_name=p_names->>'first_name' and n.legal_last_name=p_names->>'last_name'
      and n.legal_first_name=k.start_first_name and n.legal_last_name=k.start_last_name) then '{}'::text[]
      else array['names_differ'] end
    ||case when exists(select 1 from private.banned_identities b where b.identity_hmac=s.identity_hmac
      and b.retain_until>clock_timestamp()) then array['banned'] else '{}'::text[] end
    ||case when exists(select 1 from private.accepted_identity_facts f where f.identity_hmac=s.identity_hmac
      and f.revoked_at is null) then array['duplicate'] else '{}'::text[] end
    ||case when s.risk_score>50 then array['high_risk'] else '{}'::text[] end) r) x;
  select x.mode into setting_mode from private.identity_check_settings x where x.id;
  now_at:=clock_timestamp();
  -- A mode change during an already running staff upload must never queue this result.
  if setting_mode='automatic' then found_reasons:=nullif(array_remove(found_reasons,'session_moved'),'{}'); end if;
  if setting_mode in('staff_final','automatic') and found_reasons is null then
    update private.identity_checks set status='approved',finished_at=now_at,submission_id=s.id where id=k.id;
    perform internal.accept_automatic_identity_submission(k.id,s.id);
  elsif setting_mode='automatic' then
    update private.identity_checks set reasons=found_reasons where id=k.id;
    perform internal.decline_automatic_identity_submission(k.id,s.id);
  else
    update private.identity_checks set status='with_staff',finished_at=now_at,submission_id=s.id,
      reasons=coalesce(found_reasons,'{}'::text[]) where id=k.id;
  end if;
  return jsonb_build_object('status',(select x.status from private.identity_checks x where x.id=k.id),'submission_id',s.id);
end$function$;
alter function internal.complete_identity_check(uuid,uuid,text,text[],jsonb,jsonb,jsonb,jsonb,integer) owner to postgres;
revoke all on function internal.complete_identity_check(uuid,uuid,text,text[],jsonb,jsonb,jsonb,jsonb,integer) from public;
grant execute on function internal.complete_identity_check(uuid,uuid,text,text[],jsonb,jsonb,jsonb,jsonb,integer) to service_role;

commit;
