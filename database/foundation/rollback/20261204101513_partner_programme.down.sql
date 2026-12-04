-- Reviewed rollback for updates/20261204101513_partner_programme.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. Before any partner exists,
-- revert the website first; once a partner exists, run this first, then
-- revert the website (the partner page then reads the earlier fields).
-- It refuses (55000) unless every replaced function has the update's body,
-- and while any payout is recorded (money records are never dropped).
-- It puts back the earlier bodies byte for byte, drops the new functions and
-- commands, and drops the new table, columns and checks. Accepted agreements
-- stay as history in private.partner_events ('agreement_accepted').
begin;
set local lock_timeout='5s';

do $$
declare body record;
begin
  for body in select * from (values
      ('internal.frontend_privacy_export_data(uuid)', '6f3ddf9c21b43378c4026790522dee7d', '4da498a9fcd5112b164f1f1b2f0f59a0'),
      ('internal.get_frontend_partner_admin()', '0cb0d98d06162be7a9d34fe902127f4f', 'c0bb98a27742f30a00f9d4975544e5d2'),
      ('internal.my_partner_dashboard()', '5b8673477522e4e9360bf3f7de7e43ff', '5fc6096e202cc6dc55f831e1de68f8b2'),
      ('internal.partner_commission_guard()', 'a856ad39d36572068cf94647e3611eb1', '1e7fe035c70b2e324d0a9bcd31d386d4'),
      ('internal.payment_delivery_commission(uuid)', '173b97b47147f69d097daba72def56d9', '3703e545a484a08b9f5565938c84dc43'),
      ('internal.payment_partner_commission()', 'e99f071fae090328566a61186843c6e2', '1f900ae402e64b02ee4975bb13bf430f'),
      ('internal.retention_commerce(integer)', '755823787c716f14012a64aad254134d', '271dd861aa8041d505ce9e5ebc55c6f0'),
      ('internal.staff_decide_commission(uuid,text,text,text)', '32779667cba3e8278505ab58acd19522', 'd028148a971cf61e525cb1b95254ddee'),
      ('internal.staff_save_partner(uuid,text,text,integer,text)', '84211230f68fc91ae0bc3e5545b64ede', 'a98783433580f31a5d2b51c918317a4b')
    ) v(sig, reviewed, applied) loop
    if (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig)) is distinct from body.applied then
      raise exception 'Partner programme rollback: % is not the update''s body', body.sig using errcode='55000';
    end if;
  end loop;
  if exists(select 1 from private.partner_payouts) then
    raise exception 'Partner programme rollback: partner payouts are recorded' using errcode='55000';
  end if;
end$$;

drop function if exists api.staff_record_partner_payout(uuid,bigint,text,text,uuid);
drop function if exists api.enter_partner_code(text);
drop function if exists api.my_partner_code_box();
drop function if exists api.accept_partner_agreement(text,text);
drop function if exists internal.staff_record_partner_payout(uuid,bigint,text,text,uuid);
drop function if exists internal.enter_partner_code(text);
drop function if exists internal.my_partner_code_box();
drop function if exists internal.accept_partner_agreement(text,text);

CREATE OR REPLACE FUNCTION internal.frontend_privacy_export_data(p_subject uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare entry record;items jsonb;row_count integer;result jsonb:='{}';size_so_far bigint:=0;
begin
  for entry in select * from (values
    ('profile',$q$select account_id,display_name,bio,legal_first_name,legal_last_name,legal_name_locked_at,created_at,updated_at from private.profiles where account_id=$1$q$),
    ('account',$q$select id,email,email_confirmed_at,phone,phone_confirmed_at,created_at,last_sign_in_at from auth.users where id=$1 and deleted_at is null$q$),
    ('listing_drafts',$q$select category_key,price_mode,price_cents,price_negotiable,revision,expires_at from private.listing_price_drafts where owner_id=$1$q$),
    ('post_templates',$q$select id,kind,name,data,created_at,updated_at from private.post_templates where owner_id=$1 order by created_at,id$q$),
    ('posts',$q$select p.id,p.kind,p.area,p.category_key,p.activity_key,p.title,p.description,p.province_id,p.city_id,p.locality_label,
      p.status,p.status_reason,p.created_at,p.submitted_at,p.published_at,p.visible_until,p.edit_of,
      l.price_mode,l.price_cents,l.price_negotiable,l.attributes,b.business_type,e.starts_at,e.ends_at,e.timezone,
      s.slug,d.data presentation,d.contacts contact_details,c.channels,cp.source_post_id copied_from
      from private.posts p left join private.listing_details l on l.post_id=p.id left join private.business_details b on b.post_id=p.id
      left join private.event_details e on e.post_id=p.id left join private.post_slugs s on s.post_id=p.id
      left join private.post_presentations d on d.post_id=p.id left join private.post_contacts c on c.post_id=p.id
      left join private.post_copies cp on cp.post_id=p.id
      where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('post_reviews',$q$select m.post_id,m.edit_id,m.decision,m.reason,m.decided_at,m.price_only
      from private.moderation_log m join private.posts p on p.id=m.post_id where p.owner_id=$1 order by m.decided_at,m.id$q$),
    ('media_metadata',$q$select id,kind,size_bytes,mime,width,height,state,created_at,deleted_at from private.media_objects where owner_id=$1 order by created_at,id$q$),
    ('payments',$q$select p.id,p.product_kind,p.target_post_id,p.amount_cents,p.currency,p.status,p.fulfillment_status,p.merchant_reference,
      p.provider,p.created_at,p.completed_at,coalesce((p.snapshot->>'renewal')::boolean,false) renewal,
      p.snapshot->'cooling_off_consent' cooling_off_consent,p.snapshot->'renewal_starts' renewal_starts,
      (select jsonb_agg(jsonb_build_object('line_number',l.line_number,'amount_cents',l.amount_cents,'status',l.status,
          'renews_entitlement_id',l.renews_entitlement_id,'slot_count',l.slot_count,'reversal_kind',l.reversal_kind,
          'reversed_at',l.reversed_at)
        order by l.line_number) from private.payment_lines l where l.payment_id=p.id) lines
      from private.payments p where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('invoices',$q$select i.id,i.payment_id,i.invoice_number,i.amount_ex_vat_cents,i.vat_cents,i.total_cents,i.description,i.issued_at
      from private.invoices i join private.payments p on p.id=i.payment_id where p.owner_id=$1 order by i.issued_at,i.id$q$),
    ('customer_invoices',$q$select i.invoice_number,i.status,i.description,i.slots,i.unit_price_cents,i.total_cents,i.issued_at,i.due_on,
      i.buyer_name,i.buyer_address,i.buyer_registration_number,i.buyer_saved_at,i.cooling_off_consent_at,i.cooling_off_consent_version,
      i.payment_id,i.paid_at,i.voided_at,(select array_agg(l.payment_id order by l.attempt) from private.customer_invoice_payments l
        where l.invoice_id=i.id) payment_attempts
      from private.customer_invoices i where i.account_id=$1 order by i.issued_at,i.id$q$),
    ('bank_transfers',$q$select t.id,t.payment_id,v.duration_days term_days,t.slots,t.amount_received_cents,t.bank_reference,t.cleared_on,
      t.cooling_off_waiver_confirmed,t.status,t.recorded_at,t.confirmed_at,t.declined_at,t.expired_at
      from private.invoice_transfers t join private.plan_versions v on v.id=t.plan_version_id where t.account_id=$1 order by t.recorded_at,t.id$q$),
    ('entitlements',$q$select id,source,area,slot_capacity,activations_per_period,activation_period_days,max_photos,max_videos,starts_at,ends_at,status,revoked_reason,
      renews_entitlement_id,slot_id,package_id
      from private.entitlements where owner_id=$1 order by created_at,id$q$),
    ('house_slot_events',$q$select h.entitlement_id,h.action,h.ends_at,h.recorded_at from private.house_slot_events h
      join private.entitlements e on e.id=h.entitlement_id where e.owner_id=$1 order by h.recorded_at,h.id$q$),
    ('lost_day_additions',$q$select r.entitlement_id,r.days,r.starts_before,r.starts_after,r.ends_before,r.ends_after,r.reason,r.created_at
      from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id where e.owner_id=$1 order by r.created_at,r.id$q$),
    ('slot_packages',$q$select id,term_days,slot_count,created_at from private.slot_packages where owner_id=$1
      order by created_at,id$q$),
    ('package_invoice_requests',$q$select r.id,r.term_days,r.slots,r.unit_price_cents,r.total_cents,r.requested_at,r.consent_at,
      r.consent_version,r.status,r.closed_at,(select i.invoice_number from private.customer_invoices i where i.id=r.invoice_id) invoice_number,
      r.kind,r.package_id,r.days_left,r.invoiced_days
      from private.package_invoice_requests r where r.account_id=$1 order by r.requested_at,r.id$q$),
    ('post_activations',$q$select post_id,entitlement_id,activated_at,released_at,release_reason,continued
      from private.post_activations where owner_id=$1 order by activated_at,id$q$),
    ('event_submissions',$q$select post_id,submitted_at,released_at,release_reason
      from private.event_submissions where owner_id=$1 order by submitted_at,id$q$),
    ('introductory_trials',$q$select post_id,trial_entitlement_id,claimed_at,converted_at
      from private.post_trial_claims where owner_id=$1 order by claimed_at,post_id$q$),
    ('posting_terms',$q$select version,document_hash,accepted_at from private.posting_terms_acceptances where owner_id=$1 order by accepted_at,version$q$),
    ('signup_terms',$q$select version,document_hash,method,accepted_at from private.signup_terms_acceptances where account_id=$1$q$),
    ('communication_choices',$q$select purpose,granted,wording_version,recorded_at from private.communication_choice_events
      where account_id=$1 order by recorded_at,id$q$),
    ('verification_cases',$q$select id,kind,status,created_at from private.evidence_cases where subject_id=$1 order by created_at,id$q$),
    ('verification_reviews',$q$select r.case_id,r.reason,r.decision,r.created_at from private.verification_return_requests r join private.evidence_cases c on c.id=r.case_id
      where c.subject_id=$1 order by r.created_at,r.id$q$),
    ('evidence_metadata',$q$select id,case_id,purpose,state,size_bytes,created_at,retain_until,deleted_at
      from private.evidence_artifacts where owner_id=$1 order by created_at,id$q$),
    ('phone_verification',$q$select phone,verified_at,contact_changed_at,revoked_at from private.verification_phone_proofs where owner_id=$1 order by verified_at,id$q$),
    ('locality_verification',$q$select province_id,city_id,assurance,confirmed_at from private.verification_localities where owner_id=$1$q$),
    ('locality_changes',$q$select from_province_id,from_city_id,to_province_id,to_city_id,changed_at
      from private.verification_locality_changes where owner_id=$1 order by changed_at,id$q$),
    ('enquiries_sent',$q$select id,post_id,message,created_at from private.enquiries where sender_account_id=$1 order by created_at,id$q$),
    ('enquiries_received',$q$select id,post_id,message,status,created_at from private.enquiries where owner_id=$1 order by created_at,id$q$),
    ('post_likes',$q$select l.post_id,l.created_at from (select post_id,created_at,id from private.post_likes
      where account_id=$1 order by created_at desc,id limit 2000) l$q$),
    ('post_likes_summary',$q$select count(*) total,min(created_at) first_at,max(created_at) last_at
      from private.post_likes where account_id=$1$q$),
    ('notifications',$q$select id,kind,post_id,created_at,read_at from private.notifications where account_id=$1 order by created_at,id$q$),
    ('reports_submitted',$q$select id,post_id,coalesce(frontend_reason,category) category,description,status,created_at,resolved_at
      from private.reports where reporter_id=$1 order by created_at,id$q$),
    ('moderation_decisions',$q$select id,kind,reason,starts_at,ends_at,active from private.frontend_appealable_actions
      where account_id=$1 order by starts_at,id$q$),
    ('appeals',$q$select id,action_id,kind,reason,status,reviewer_rationale,created_at,resolved_at from private.frontend_appeals
      where appellant_id=$1 order by created_at,id$q$),
    ('organisation_applications',$q$select id,organisation_id,programme_id,post_id,reason,member_reference,share_representative_name,consented_at,
      status,info_request,info_response,decision_at,decision_note,created_at from private.organisation_applications where applicant_id=$1 order by created_at,id$q$),
    ('organisation_affiliations',$q$select a.id,a.organisation_id,a.programme_id,a.post_id,a.affiliation_type,a.status,a.confirmed_at,a.revoked_at,a.revoke_reason
      from private.organisation_affiliations a where a.account_id=$1 order by a.created_at,a.id$q$),
    ('organisation_roles',$q$select organisation_id,role,created_at from private.organisation_admins where account_id=$1 order by created_at,organisation_id$q$),
    ('institution_registrations',$q$select id,name,organisation_type,website,official_email,status,created_at,decided_at,decision_reason,organisation_id
      from private.organisation_registrations where applicant_id=$1 order by created_at,id$q$),
    ('sponsorships',$q$select id,organisation_id,post_id,sponsor_type,status,starts_at,ends_at,ended_at,end_reason
      from private.organisation_sponsorships where owner_id=$1 order by created_at,id$q$),
    ('partner_account',$q$select id,code,status,commission_bps,created_at,updated_at from private.partners where account_id=$1 order by created_at,id$q$),
    ('partner_commissions',$q$select c.id,c.base_cents,c.rate_bps,c.amount_cents,c.status,c.eligible_at,c.approved_at,c.paid_at,c.reversed_at
      from private.partner_commissions c join private.partners p on p.id=c.partner_id where p.account_id=$1 order by c.created_at,c.id$q$),
    ('acquisition',$q$select source,campaign,landing_path,referrer_host,first_touch_at,recorded_at from private.account_acquisitions where account_id=$1$q$),
    ('account_closure',$q$select closed_at,evidence_delete_after from private.account_closures where user_id=$1$q$),
    ('data_requests',$q$select id,type,description,status,received_at,due_by,extended_due_at,extension_reason,response_summary,completed_at
      from private.privacy_requests where subject_user_id=$1 order by received_at,id$q$)
  ) as registry(dataset,statement) loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb),count(*) from ('||entry.statement||' limit 2501)x'
      into items,row_count using p_subject;
    size_so_far:=size_so_far+octet_length(items::text);
    if row_count>2500 or size_so_far>4194304 then raise exception 'privacy export exceeds the direct delivery limit' using errcode='PT413';end if;
    result:=result||jsonb_build_object(entry.dataset,items);
  end loop;
  return result;
end$function$;
alter function internal.frontend_privacy_export_data(uuid) owner to postgres;
revoke all on function internal.frontend_privacy_export_data(uuid) from public;

CREATE OR REPLACE FUNCTION internal.get_frontend_partner_admin()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('partner:manage');result jsonb;
begin
  select jsonb_build_object('actor_id',actor,'default_rate_bps',2000,
    'partners',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc) from (
      select p.id,p.account_id,p.code,p.status,p.commission_bps,p.created_at,
        internal.profile_public_name(pr.display_name) as display_name,
        (select count(*) from private.account_acquisitions a where a.partner_id=p.id) referrals
      from private.partners p left join private.profiles pr on pr.account_id=p.account_id order by p.created_at desc,p.id desc limit 500)x),'[]'::jsonb),
    'commissions',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc) from (
      select c.id,c.partner_id,p.code partner_code,c.base_cents::text,c.amount_cents::text,c.rate_bps,c.status,c.eligible_at,c.created_at,pay.status payment_status
      from private.partner_commissions c join private.partners p on p.id=c.partner_id
      join private.payments pay on pay.id=c.payment_id order by c.created_at desc,c.id desc limit 200)x),'[]'::jsonb)
  ) into result;
  perform internal.staff_actor('partner:manage');return result;
end$function$;
alter function internal.get_frontend_partner_admin() owner to postgres;
revoke all on function internal.get_frontend_partner_admin() from public;
grant execute on function internal.get_frontend_partner_admin() to authenticated;

CREATE OR REPLACE FUNCTION internal.my_partner_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); p private.partners;
begin
  select * into p from private.partners x where x.account_id=actor;
  if not found then return null; end if;
  return jsonb_build_object('code',p.code,'status',p.status,'rate_bps',coalesce(p.commission_bps,2000),
    'referrals',(select count(*) from private.account_acquisitions a where a.partner_id=p.id),
    'paying_referrals',(select count(distinct c.referred_account_id) from private.partner_commissions c
      where c.partner_id=p.id and c.status<>'reversed'),
    'totals',(select coalesce(jsonb_object_agg(t.status,t.total::text),'{}') from (select c.status,sum(c.amount_cents) total
      from private.partner_commissions c where c.partner_id=p.id group by c.status) t),
    'recent',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'amount_cents',c.amount_cents::text,
        'base_cents',c.base_cents::text,'status',c.status,'created_at',c.created_at,'eligible_at',c.eligible_at,
        'paid_at',c.paid_at) order by c.created_at desc,c.id desc),'[]')
      from (select * from private.partner_commissions x where x.partner_id=p.id
        order by x.created_at desc,x.id desc limit 50) c));
end;
$function$;
alter function internal.my_partner_dashboard() owner to postgres;
revoke all on function internal.my_partner_dashboard() from public;
grant execute on function internal.my_partner_dashboard() to authenticated;

CREATE OR REPLACE FUNCTION internal.partner_commission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- An erasure unlinks the erased account from this kept record (20261116175757_close_and_erase_account.sql);
  -- nothing else may change with it.
  if tg_op = 'UPDATE' and coalesce(pg_catalog.current_setting('vm.erasure', true), '') <> '' then
    if internal.erasure_unlinks(to_jsonb(old), to_jsonb(new), array['referred_account_id']) then
      return new;
    end if;
  end if;
  if (new.id,new.partner_id,new.payment_id,new.payment_line_id,new.referred_account_id,new.base_cents,new.rate_bps,
      new.amount_cents,new.eligible_at,new.created_at) is distinct from (old.id,old.partner_id,old.payment_id,
      old.payment_line_id,old.referred_account_id,old.base_cents,old.rate_bps,old.amount_cents,old.eligible_at,
      old.created_at)
    or old.status='reversed'
    or (old.status,new.status) not in(('pending','pending'),('pending','approved'),('pending','reversed'),
      ('approved','approved'),('approved','paid'),('approved','reversed'),('paid','paid'),('paid','reversed')) then
    raise exception 'commission history is immutable' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.partner_commission_guard() owner to postgres;
revoke all on function internal.partner_commission_guard() from public;

CREATE OR REPLACE FUNCTION internal.payment_delivery_commission(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; acq private.account_acquisitions; partner private.partners; rate integer; made integer := 0;
begin
  select * into pay from private.payments p where p.id = p_payment_id;
  if not found or pay.status <> 'complete' or pay.fulfillment_status <> 'fulfilled' then return 0; end if;
  select * into acq from private.account_acquisitions a where a.account_id = pay.owner_id;
  if acq.partner_id is null then return 0; end if;
  select * into partner from private.partners p where p.id = acq.partner_id;
  if partner.status <> 'active' or partner.account_id = pay.owner_id then return 0; end if;
  rate := coalesce(partner.commission_bps, 2000);
  if exists(select 1 from private.payment_lines l where l.payment_id = pay.id) then
    insert into private.partner_commissions(partner_id, payment_id, payment_line_id, referred_account_id, base_cents, rate_bps,
        amount_cents, eligible_at)
      select partner.id, pay.id, l.id, pay.owner_id, l.amount_cents, rate, floor(l.amount_cents::numeric*rate/10000),
        statement_timestamp()+interval '30 days'
      from private.payment_lines l where l.payment_id = pay.id and l.status = 'open' order by l.line_number
      on conflict (payment_line_id) where payment_line_id is not null do nothing;
  else
    insert into private.partner_commissions(partner_id, payment_id, referred_account_id, base_cents, rate_bps, amount_cents,
        eligible_at)
      values(partner.id, pay.id, pay.owner_id, pay.amount_cents, rate, floor(pay.amount_cents::numeric*rate/10000),
        statement_timestamp()+interval '30 days')
      on conflict (payment_id) where payment_line_id is null do nothing;
  end if;
  get diagnostics made = row_count;
  return made;
end;
$function$;
alter function internal.payment_delivery_commission(uuid) owner to postgres;
revoke all on function internal.payment_delivery_commission(uuid) from public;

CREATE OR REPLACE FUNCTION internal.payment_partner_commission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare acq private.account_acquisitions; partner private.partners; c record; rate integer;
begin
  if new.status in('refunded','chargeback') then
    for c in select x.id,p.account_id from private.partner_commissions x join private.partners p on p.id=x.partner_id
        where x.payment_id=new.id and x.status<>'reversed' for update of x loop
      update private.partner_commissions set status='reversed',reversed_at=statement_timestamp(),
        reversal_reason='Payment '||new.status where id=c.id;
      perform internal.notify_account(c.account_id,'partner_commission_reversed',c.id,null,null);
    end loop;
    return null;
  end if;
  -- Only a delivered purchase earns commission: money sent to staff for
  -- reconciliation (needs_reconciliation) earns none.
  if new.status<>'complete' or new.fulfillment_status<>'fulfilled' then return null; end if;
  select * into acq from private.account_acquisitions a where a.account_id=new.owner_id;
  if acq.partner_id is null then return null; end if;
  select * into partner from private.partners p where p.id=acq.partner_id;
  if partner.status<>'active' or partner.account_id=new.owner_id then return null; end if;
  rate:=coalesce(partner.commission_bps,2000);
  if exists(select 1 from private.payment_lines l where l.payment_id=new.id) then
    insert into private.partner_commissions(partner_id,payment_id,payment_line_id,referred_account_id,base_cents,rate_bps,
        amount_cents,eligible_at)
      select partner.id,new.id,l.id,new.owner_id,l.amount_cents,rate,floor(l.amount_cents::numeric*rate/10000),
        statement_timestamp()+interval '30 days'
      from private.payment_lines l where l.payment_id=new.id and l.status='open' order by l.line_number
      on conflict (payment_line_id) where payment_line_id is not null do nothing;
  else
    insert into private.partner_commissions(partner_id,payment_id,referred_account_id,base_cents,rate_bps,amount_cents,
        eligible_at)
      values(partner.id,new.id,new.owner_id,new.amount_cents,rate,floor(new.amount_cents::numeric*rate/10000),
        statement_timestamp()+interval '30 days')
      on conflict (payment_id) where payment_line_id is null do nothing;
  end if;
  return null;
end;
$function$;
alter function internal.payment_partner_commission() owner to postgres;
revoke all on function internal.payment_partner_commission() from public;

CREATE OR REPLACE FUNCTION internal.retention_commerce(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare provider_events integer; invoices integer; addon_windows integer; partner_events integer;
  commissions integer; acquisitions integer; sponsorships integer; trial_claims integer; activations integer;
  entitlements integer; payments integer; customer_invoices integer; bank_transfers integer; slot_packages integer;
  package_invoice_requests integer;
begin
  -- Package invoice requests (20261119025106) declined or withdrawn: five tax
  -- years after they closed, as declined bank transfers. An issued one goes
  -- with its invoice (below).
  delete from private.package_invoice_requests where id in(select r.id from private.package_invoice_requests r
    where r.status in('declined','withdrawn') and internal.retention_tax_year_due(r.closed_at)
    order by r.closed_at limit p_limit);
  get diagnostics package_invoice_requests=row_count;
  delete from private.provider_events where id in(select e.id from private.provider_events e
    where internal.retention_tax_year_due(e.received_at) order by e.received_at limit p_limit);
  get diagnostics provider_events=row_count;
  delete from private.invoices where id in(select i.id from private.invoices i
    where internal.retention_tax_year_due(i.issued_at) order by i.issued_at limit p_limit);
  get diagnostics invoices=row_count;
  -- Recorded bank transfers: five tax years after they were confirmed,
  -- declined, expired or recorded, and always with the invoice they name.
  delete from private.invoice_transfers where id in(select t.id from private.invoice_transfers t
    where internal.retention_tax_year_due(coalesce(t.confirmed_at,t.declined_at,t.expired_at,t.recorded_at))
      or t.customer_invoice_id in(select i.id from private.customer_invoices i
        where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at)))
    order by t.recorded_at limit p_limit);
  get diagnostics bank_transfers=row_count;
  delete from private.customer_invoice_payments where invoice_id in(select i.id from private.customer_invoices i
    where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at))
      and not exists(select 1 from private.invoice_transfers t where t.customer_invoice_id=i.id)
    order by i.issued_at limit p_limit);
  delete from private.customer_invoices where id in(select i.id from private.customer_invoices i
    where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at))
      and not exists(select 1 from private.customer_invoice_payments l where l.invoice_id=i.id)
      and not exists(select 1 from private.invoice_transfers t where t.customer_invoice_id=i.id)
    order by i.issued_at limit p_limit);
  get diagnostics customer_invoices=row_count;
  delete from private.post_addon_windows where id in(select w.id from private.post_addon_windows w
    where coalesce(w.revoked_at,w.ends_at)<=statement_timestamp()
      and internal.retention_tax_year_due(coalesce(w.revoked_at,w.ends_at)) order by w.ends_at limit p_limit);
  get diagnostics addon_windows=row_count;
  delete from private.partner_events where id in(select e.id from private.partner_events e
    where internal.retention_tax_year_due(e.created_at) order by e.created_at limit p_limit);
  get diagnostics partner_events=row_count;
  delete from private.partner_commissions where id in(select c.id from private.partner_commissions c
    where c.status in('paid','reversed') and internal.retention_tax_year_due(coalesce(c.reversed_at,c.paid_at))
      and not exists(select 1 from private.partner_events e where e.commission_id=c.id)
    order by c.created_at limit p_limit for update skip locked);
  get diagnostics commissions=row_count;
  delete from private.account_acquisitions where account_id in(select a.account_id from private.account_acquisitions a
    where internal.retention_tax_year_due(a.recorded_at) order by a.recorded_at limit p_limit);
  get diagnostics acquisitions=row_count;
  delete from private.organisation_sponsorships where id in(select s.id from private.organisation_sponsorships s
    where s.status in('ended','revoked') and internal.retention_tax_year_due(s.ended_at)
    order by s.ended_at limit p_limit for update skip locked);
  get diagnostics sponsorships=row_count;
  delete from private.post_trial_claims where post_id in(select c.post_id from private.post_trial_claims c
    where internal.retention_tax_year_due(coalesce(c.converted_at,c.claimed_at)) order by c.claimed_at limit p_limit);
  get diagnostics trial_claims=row_count;
  delete from private.post_activations where id in(select a.id from private.post_activations a
    where a.released_at is not null and internal.retention_tax_year_due(a.released_at)
      and not exists(select 1 from private.post_trial_claims c where c.converted_by_activation_id=a.id)
    order by a.released_at limit p_limit for update skip locked);
  get diagnostics activations=row_count;
  -- A slot's periods go newest first: a grant stays while a later renewal (or
  -- a payment line) still names it.
  delete from private.entitlements where id in(select e.id from private.entitlements e
    where (e.status='revoked' or e.ends_at<=statement_timestamp())
      and internal.retention_tax_year_due(coalesce(e.ends_at,e.created_at))
      and not exists(select 1 from private.organisation_sponsorships s where s.entitlement_id=e.id)
      and not exists(select 1 from private.post_activations a where a.entitlement_id=e.id)
      and not exists(select 1 from private.post_trial_claims c where c.trial_entitlement_id=e.id)
      and not exists(select 1 from private.trial_identities t where t.entitlement_id=e.id)
      and not exists(select 1 from private.entitlements r where r.renews_entitlement_id=e.id or r.slot_id=e.id)
      and not exists(select 1 from private.payment_lines l where l.renews_entitlement_id=e.id)
    order by e.created_at limit p_limit for update skip locked);
  get diagnostics entitlements=row_count;
  -- A Multi-listing package (20261114154823) goes with the last of its grants,
  -- which follow their payments' five tax years.
  delete from private.slot_packages where id in(select k.id from private.slot_packages k
    where internal.retention_tax_year_due(k.created_at)
      and not exists(select 1 from private.entitlements e where e.package_id=k.id)
    order by k.created_at limit p_limit for update skip locked);
  get diagnostics slot_packages=row_count;
  delete from private.payments where id in(select p.id from private.payments p
    where p.status<>'pending' and internal.retention_tax_year_due(coalesce(p.completed_at,p.status_changed_at,p.created_at))
      and not exists(select 1 from private.entitlements e where e.payment_id=p.id)
      and not exists(select 1 from private.invoices i where i.payment_id=p.id)
      and not exists(select 1 from private.partner_commissions c where c.payment_id=p.id)
      and not exists(select 1 from private.post_addon_windows w where w.payment_id=p.id)
      and not exists(select 1 from private.provider_events e where e.payment_id=p.id)
      and not exists(select 1 from private.customer_invoice_payments l where l.payment_id=p.id)
      and not exists(select 1 from private.customer_invoices ci where ci.payment_id=p.id)
      and not exists(select 1 from private.invoice_transfers t where t.payment_id=p.id)
    order by p.created_at limit p_limit for update skip locked);
  get diagnostics payments=row_count;
  return jsonb_build_object('provider_events',provider_events,'invoices',invoices,'addon_windows',addon_windows,
    'partner_events',partner_events,'partner_commissions',commissions,'account_acquisitions',acquisitions,
    'sponsorships',sponsorships,'post_trial_claims',trial_claims,'post_activations',activations,
    'entitlements',entitlements,'payments',payments,'customer_invoices',customer_invoices,
    'bank_transfers',bank_transfers,'slot_packages',slot_packages,
    'package_invoice_requests',package_invoice_requests);
end;
$function$;
alter function internal.retention_commerce(integer) owner to postgres;
revoke all on function internal.retention_commerce(integer) from public;

CREATE OR REPLACE FUNCTION internal.staff_decide_commission(p_commission uuid, p_action text, p_reference text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('partner:manage'); c private.partner_commissions; owner uuid;
begin
  perform internal.organisation_reason(p_reason);
  select * into c from private.partner_commissions x where x.id=p_commission for update;
  if not found then raise exception 'commission not found' using errcode='PT404',detail='commission_unavailable'; end if;
  actor:=internal.staff_actor('partner:manage');
  select p.account_id into owner from private.partners p where p.id=c.partner_id;
  if owner=actor or c.referred_account_id=actor then
    raise exception 'staff cannot decide their own commission' using errcode='42501',detail='self_partner'; end if;
  if p_action='approve' then
    if c.status<>'pending' or c.eligible_at>statement_timestamp()
      or not exists(select 1 from private.payments pay where pay.id=c.payment_id and pay.status='complete') then
      raise exception 'commission is not due' using errcode='PT409',detail='commission_state'; end if;
    update private.partner_commissions set status='approved',approved_at=statement_timestamp(),approved_by=actor
      where id=c.id returning * into c;
    perform internal.notify_account(owner,'partner_commission_approved',c.id,null,null);
  elsif p_action='mark_paid' then
    if c.status<>'approved' then
      raise exception 'commission is not approved' using errcode='PT409',detail='commission_state'; end if;
    if p_reference is null or not internal.plain_text_valid(p_reference,3,120,false) then
      raise exception 'payout reference required' using errcode='22023',detail='commission_invalid'; end if;
    update private.partner_commissions set status='paid',paid_at=statement_timestamp(),paid_by=actor,
      paid_reference=p_reference where id=c.id returning * into c;
  elsif p_action='reverse' then
    if c.status='reversed' then
      raise exception 'commission already reversed' using errcode='PT409',detail='commission_state'; end if;
    update private.partner_commissions set status='reversed',reversed_at=statement_timestamp(),reversed_by=actor,
      reversal_reason=p_reason where id=c.id returning * into c;
    perform internal.notify_account(owner,'partner_commission_reversed',c.id,null,null);
  else
    raise exception 'unknown action' using errcode='22023',detail='commission_invalid';
  end if;
  insert into private.partner_events(partner_id,commission_id,actor_id,action,reason)
    values(c.partner_id,c.id,actor,'commission_'||p_action,p_reason);
  return jsonb_build_object('id',c.id,'status',c.status);
end;
$function$;
alter function internal.staff_decide_commission(uuid,text,text,text) owner to postgres;
revoke all on function internal.staff_decide_commission(uuid,text,text,text) from public;
grant execute on function internal.staff_decide_commission(uuid,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.staff_save_partner(p_account uuid, p_action text, p_code text, p_commission_bps integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('partner:manage'); p private.partners;
begin
  perform internal.organisation_reason(p_reason);
  if p_account is null or p_account=actor then
    raise exception 'staff cannot manage their own partner record' using errcode='42501',detail='self_partner'; end if;
  perform internal.lock_verification_subject(p_account);
  select * into p from private.partners x where x.account_id=p_account for update;
  actor:=internal.staff_actor('partner:manage');
  if p_commission_bps is not null and p_commission_bps not between 0 and 2000 then
    raise exception 'invalid rate' using errcode='22023',detail='partner_invalid'; end if;
  if p_action='create' then
    if p.id is not null then raise exception 'already a partner' using errcode='PT409',detail='partner_exists'; end if;
    if p_code is null or p_code !~ '^[A-Z0-9]{4,16}$' then
      raise exception 'invalid code' using errcode='22023',detail='partner_invalid'; end if;
    if not exists(select 1 from private.current_account_access u where u.id=p_account) then
      raise exception 'account unavailable' using errcode='PT409',detail='partner_account_unavailable'; end if;
    if exists(select 1 from private.partners x where x.code=p_code) then
      raise exception 'code taken' using errcode='PT409',detail='partner_code_taken'; end if;
    insert into private.partners(account_id,code,commission_bps,created_by) values(p_account,p_code,p_commission_bps,actor)
      returning * into p;
  elsif p.id is null then
    raise exception 'partner not found' using errcode='PT404',detail='partner_unavailable';
  elsif p_action='activate' then
    if internal.current_verified_identity(p_account) is null then
      raise exception 'verified identity required' using errcode='PT409',detail='verification_required'; end if;
    update private.partners set status='active',revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  elsif p_action='suspend' then
    update private.partners set status='suspended',revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  elsif p_action='set_rate' then
    update private.partners set commission_bps=p_commission_bps,revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  else
    raise exception 'unknown action' using errcode='22023',detail='partner_invalid';
  end if;
  insert into private.partner_events(partner_id,actor_id,action,reason) values(p.id,actor,'partner_'||p_action,p_reason);
  return jsonb_build_object('id',p.id,'code',p.code,'status',p.status,'commission_bps',p.commission_bps,
    'revision',p.revision);
end;
$function$;
alter function internal.staff_save_partner(uuid,text,text,integer,text) owner to postgres;
revoke all on function internal.staff_save_partner(uuid,text,text,integer,text) from public;
grant execute on function internal.staff_save_partner(uuid,text,text,integer,text) to authenticated;

drop function if exists internal.partner_due(uuid);

drop index if exists private.partner_commissions_clawback_idx;
drop index if exists private.partner_commissions_recovered_idx;
drop index if exists private.partner_commissions_payout_idx;
alter table private.partner_commissions drop constraint if exists partner_commissions_payout_check;
alter table private.partner_commissions drop column if exists recovered_payout_id;
alter table private.partner_commissions drop column if exists payout_id;
drop table if exists private.partner_payouts;
alter table private.partners drop constraint if exists partners_active_agreement_check;
alter table private.partners drop constraint if exists partners_agreement_check;
alter table private.partners drop column if exists agreement_signed_name;
alter table private.partners drop column if exists agreement_accepted_at;
alter table private.partners drop column if exists agreement_version;

commit;
