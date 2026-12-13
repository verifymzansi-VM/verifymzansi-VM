-- Staff compare the submitted documents directly with the live CIPC register.
begin;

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
      where e.check_id=x.id and ((e.artifact_id=d.owner_file or (x.status not in ('pending','info_requested') and e.artifact_id=d.official_file)) or e.kind in ('applicant_id','director_id'))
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
        hard:=array_append(hard,'Documents are missing, expired or inconsistent.');
      elsif owner_doc.summary->>'registrationNumber' is distinct from d.registration_number then
        hard:=array_append(hard,'The document must show the same enterprise number.');
      elsif coalesce(length(btrim(owner_doc.summary->>'registeredName')),0) not between 2 and 250 then
        hard:=array_append(hard,'No readable enterprise name.');
      elsif lower(btrim(owner_doc.summary->>'enterpriseStatus')) <> 'in business' then
        hard:=array_append(hard,'The document does not show In Business.');
      end if;
      company_name:=owner_doc.summary->>'registeredName';
      if d.route='representative' then
        if d.representative_verified_at is null or not d.domain_confirmed or not d.callback_confirmed then
          hard:=array_append(hard,'Confirm the representative by work email and independent callback.');
        end if;
        role_text:='representative';position_text:=d.representative_position;
      elsif owner_doc.artifact_id is not null then
        if owner_doc.owner_match_fingerprint is null or not exists(select 1 from private.accepted_identity_facts f
          where f.owner_id=x.owner_id and f.identity_hmac=owner_doc.owner_match_fingerprint and f.revoked_at is null) then
          hard:=array_append(hard,'No matching director or member ID on the document.');
        else
          role_text:=case when owner_doc.owner_match_position ilike '%member%' then 'member' else 'director' end;
          position_text:=owner_doc.owner_match_position;
        end if;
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

CREATE OR REPLACE FUNCTION internal.decide_frontend_cipc(p_case uuid, p_expected timestamp with time zone, p_action text, p_generation text, p_nonce uuid, p_note text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_confirmed boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('verification:decide_routine');x private.frontend_business_checks;c private.evidence_cases;
  d private.frontend_cipc_reviews;doc private.frontend_cipc_documents;root private.current_account_companies;
  now_at timestamptz;new_status text;note_text text;name text;role_text text;position_text text;office jsonb;expiry timestamptz;
begin
  if p_action is null or p_action not in('approve','reject')
    or (p_reason is not null and p_reason !~ '^[a-z0-9_]{1,80}$')
    then raise exception 'valid CIPC decision required' using errcode='22023';end if;
  if p_action='reject' then
    note_text:=internal.privacy_text(btrim(p_note,E' \t\r\n'),1,1000);
  end if;
  x:=internal.lock_frontend_cipc_case(p_case);actor:=internal.staff_actor('verification:decide_routine');now_at:=clock_timestamp();
  if actor=x.owner_id then raise exception 'independent reviewer required' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.status not in ('pending','info_requested') then raise exception 'represented CIPC case changed' using errcode='PT409';end if;
  select * into c from private.evidence_cases where id=x.id;
  perform internal.assert_evidence_claim(c,actor,p_generation,p_nonce);
  select * into d from private.frontend_cipc_reviews where check_id=x.id for update;
  if d.submitted_at is null then raise exception 'owner intake is not yet confirmed' using errcode='PT409';end if;
  if p_action='approve' then
    -- Staff attest to the company details, live status and identity in BizPortal.
    if x.kind='cipc' and p_confirmed is distinct from true
      then raise exception 'confirm the BizPortal review' using errcode='22023';end if;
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
        and (f.artifact_id=d.owner_file or f.kind in ('applicant_id','director_id'))
        and not exists(select 1 from private.evidence_access_log l where l.case_id=x.id and l.staff_id=actor
          and l.claim_generation=c.claim_generation and l.artifact_ids=array[f.artifact_id]))
        then raise exception 'review each current document' using errcode='PT409';end if;
      select e.* into doc from private.frontend_cipc_documents e join private.evidence_artifacts a on a.id=e.artifact_id
        where e.artifact_id=d.owner_file and e.check_id=x.id and e.source='owner_upload' and e.actor_id=x.owner_id
          and e.recorded_at is not null and a.state='clean' and a.content_sha256=e.content_digest
          and (a.retain_until is null or a.retain_until>now_at);
      if not found or doc.summary->>'registrationNumber' is distinct from d.registration_number
        or lower(btrim(doc.summary->>'enterpriseStatus')) <> 'in business'
        then raise exception 'check the submitted registration and status' using errcode='PT409';end if;
      name:=internal.privacy_text(doc.summary->>'registeredName',2,250);
      office:=coalesce(d.office_override,nullif(doc.summary->'registeredOffice','null'::jsonb));
      if d.route='representative' then
        if d.representative_verified_at is null or not d.domain_confirmed or not d.callback_confirmed
          then raise exception 'work email and independent callback required' using errcode='PT409';end if;
        role_text:='representative';position_text:=d.representative_position;
      else
        if doc.owner_match_fingerprint is null or not exists(select 1 from private.accepted_identity_facts f
          where f.owner_id=x.owner_id and f.identity_hmac=doc.owner_match_fingerprint and f.revoked_at is null)
          then raise exception 'reviewed owner does not match a submitted director' using errcode='PT409';end if;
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

commit;
