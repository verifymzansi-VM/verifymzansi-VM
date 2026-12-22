-- Deploy the compatible website first, then apply after the automatic routing update.
begin;

alter table private.verification_identity_submissions
  drop constraint verification_identity_submissions_recipe_check,
  add constraint verification_identity_submissions_recipe_check CHECK (recipe = 'manual-id-selfie-v1'::text AND id_artifact_id IS NOT NULL AND selfie_artifact_id IS NOT NULL OR recipe = 'didit-decision-v1'::text AND id_artifact_id IS NULL AND number_erased_at IS NOT NULL AND risk_score <= 50);

alter table private.notifications drop constraint notifications_kind_check,
  add constraint notifications_kind_check CHECK (kind = ANY (ARRAY['admin_identity_approved'::text, 'admin_identity_declined'::text, 'enquiry_received'::text, 'organisation_application_received'::text, 'organisation_application_decided'::text, 'organisation_affiliation_ended'::text, 'organisation_sponsorship_activated'::text, 'organisation_sponsorship_ended'::text, 'partner_commission_approved'::text, 'partner_commission_reversed'::text, 'account_warning'::text, 'content_hidden'::text, 'account_suspended'::text, 'account_banned'::text, 'appeal_decided'::text, 'business_check_update'::text, 'verification_returned'::text, 'identity_accepted'::text, 'verification_phone_confirmed'::text, 'payment_completed'::text, 'payment_reversed'::text, 'payment_reconciliation_required'::text, 'trial_started'::text, 'post_expired'::text, 'draft_deletion_warning'::text, 'post_deleted'::text, 'post_sold'::text, 'post_kept'::text, 'slot_renewal_reminder'::text, 'post_approved'::text, 'post_rejected'::text, 'post_changes_approved'::text, 'post_changes_rejected'::text, 'invoice_issued'::text, 'content_restored'::text, 'privacy_request_approved'::text, 'privacy_export_made'::text, 'event_ended'::text, 'sticker_renewal_reminder'::text, 'term_ending_notice'::text, 'free_credit_reminder'::text, 'package_team_invite'::text, 'organisation_membership_ending'::text, 'organisation_registration_decided'::text]));

-- Only terminal transitions. No member details, links to evidence or reasons in the inbox.
create function internal.notify_identity_check_admins() returns trigger
language plpgsql set search_path to 'pg_catalog' as $function$
begin
  perform internal.notify_account(r.user_id,'admin_identity_'||new.status,new.id,null,null)
    from private.staff_roles r join private.current_account_access a on a.id=r.user_id
    where r.role='admin' and r.revoked_at is null;
  return new;
end;
$function$;
alter function internal.notify_identity_check_admins() owner to postgres;
revoke all on function internal.notify_identity_check_admins() from public;
create trigger identity_check_admin_notice after update of status on private.identity_checks
  for each row when (old.status='started' and new.status in ('approved','declined'))
  execute function internal.notify_identity_check_admins();

CREATE OR REPLACE FUNCTION internal.complete_identity_check(p_check uuid, p_session_id uuid, p_outcome text, p_reasons text[] DEFAULT '{}'::text[], p_id_front jsonb DEFAULT NULL::jsonb, p_selfie jsonb DEFAULT NULL::jsonb, p_identity jsonb DEFAULT NULL::jsonb, p_names jsonb DEFAULT NULL::jsonb, p_risk_score integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare k private.identity_checks; subject uuid; done jsonb; submitted jsonb; s private.verification_identity_submissions;
  art private.evidence_artifacts; c private.evidence_cases; fp text; risk integer;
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
    if p_id_front is not null or (p_selfie is not null and p_outcome<>'approved') or p_names is not null or p_risk_score is not null then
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
      -- Didit checks the images. Repeat the eligibility checks with the selfie receipt before accepting.
      risk:=(internal.assess_identity_upload(subject,fp,null,p_selfie->>'content_sha256')->>'risk_score')::integer;
      if risk>50 then found_reasons:=array_append(found_reasons,'high_risk'); end if;
    end if;
    if cardinality(found_reasons)>0 then
      update private.identity_checks set status='declined',finished_at=now_at,declined_at=now_at,
        reasons=found_reasons,provider_delete_due=now_at+interval '5 days' where id=k.id;
      return jsonb_build_object('status','declined','submission_id',null);
    end if;

    -- Reserve only after eligibility checks. Serialised retries share an immutable target.
    select a.* into art from private.evidence_artifacts a where a.id=k.selfie_artifact_id
      and a.owner_id=subject and a.case_id=c.id and a.state='intent' and a.purpose='selfie'
      and a.created_at>clock_timestamp()-interval '30 minutes' for update;
    if p_selfie is null then
      if art.id is null then
        insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
          values(c.id,subject,'selfie','evidence/'||c.id||'/'||pg_catalog.gen_random_uuid()) returning * into art;
        update private.identity_checks set selfie_artifact_id=art.id where id=k.id;
      end if;
      return jsonb_build_object('status','selfie_required','artifact_id',art.id,'object_key',art.object_key);
    end if;
    if art.id is null or p_selfie->>'artifact_id' is distinct from art.id::text
      or jsonb_typeof(p_selfie) is distinct from 'object'
      or p_selfie-array['artifact_id','stored_sha256','content_sha256','size']<>'{}'::jsonb
      or jsonb_typeof(p_selfie->'size') is distinct from 'number' or p_selfie->>'stored_sha256' is null then
      raise exception 'reserved selfie receipt required' using errcode='22023'; end if;
    done:=internal.complete_evidence_upload(art.id,p_selfie->>'stored_sha256',p_selfie->>'content_sha256',(p_selfie->>'size')::integer);
    c.version:=(done->>'case_version')::integer;
    -- Invalidate pending subject decisions and snapshot the legal names.
    update private.evidence_cases set version=version+1
      where subject_id=subject and status='open' and kind in('kyc','business');
    insert into private.verification_identity_submissions(case_id,owner_id,case_version,selfie_artifact_id,identity_hmac,
      identity_key_id,encryption_key_id,number_erased_at,receipt_id,recipe,risk_score)
      values(c.id,subject,c.version+1,art.id,fp,'identity-match-v1','identity-number-v1',now_at,k.id,'didit-decision-v1',risk)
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

-- An empty case left after a decline is not pending. Area completion is separate from ID approval.
CREATE OR REPLACE FUNCTION internal.find_staff_account(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('account:restore'); query text := lower(btrim(p_query));
  found_id uuid; answer jsonb;
begin
  if query is null or length(query) not between 3 and 254 then
    raise exception 'an exact email address or account number is required' using errcode = '22023',
      detail = 'account_query_invalid';
  end if;
  if query ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select u.id into found_id from auth.users u where u.id = query::uuid and not u.is_anonymous;
  elsif position('@' in query) > 1 then
    select u.id into found_id from auth.users u where lower(u.email) = query and not u.is_anonymous;
  else
    raise exception 'an exact email address or account number is required' using errcode = '22023',
      detail = 'account_query_invalid';
  end if;
  insert into private.staff_account_lookups (staff_id, account_id) values (actor, found_id);
  if found_id is not null then
    select jsonb_build_object('id', u.id,
        'name', internal.profile_public_name(p.display_name),
        'joined_at', u.created_at,
        'closed_at', e.closed_at, 'erase_after', e.erase_after, 'erased_at', e.erased_at,
        'id_check', case when internal.frontend_business_identity_reviewed(u.id) then 'accepted'
          when exists (select 1 from private.evidence_cases c where c.subject_id = u.id and c.kind = 'kyc'
            and c.status = 'open' and (
              exists(select from private.identity_checks k where k.case_id=c.id and k.status='started'
                and k.expires_at>statement_timestamp())
              or exists(select from private.verification_current_submissions v where v.case_id=c.id
                and internal.identity_submission_waiting(v.submission_id)))) then 'pending' else 'none' end,
        'restrictions', (select count(*) from private.frontend_account_restrictions x where x.account_id = u.id
          and x.lifted_at is null and x.starts_at <= statement_timestamp()
          and (x.ends_at is null or x.ends_at > statement_timestamp())))
      into answer
      from auth.users u left join private.profiles p on p.account_id = u.id
      left join private.account_erasures e on e.user_id = u.id
      where u.id = found_id;
  end if;
  perform internal.staff_actor('account:restore');
  return jsonb_build_object('account', answer);
end;
$function$;
alter function internal.find_staff_account(text) owner to postgres;
revoke all on function internal.find_staff_account(text) from public;
grant execute on function internal.find_staff_account(text) to authenticated;

commit;
