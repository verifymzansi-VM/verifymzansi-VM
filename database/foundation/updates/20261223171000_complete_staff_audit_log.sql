-- Complete the staff audit log, and show payment entries to staff with
-- payment access (23 December 2026).
--
-- private.frontend_staff_nonpayment_audit_events and
-- private.frontend_staff_audit_events (full definitions) list staff actions
-- kept in their own tables: member invitations, the ID check and sign-up
-- settings, support tickets, social media marks, released phone numbers, ID and
-- business check outcomes, holds, usage alarms, refused registrations, that an
-- organisation note was added, duplicate event flags, free credits, lost days,
-- house slots, slot limits, package invoice requests and closed refunds. The
-- type of every authority request is named; an unknown one reads "other request".
--
-- internal.get_frontend_staff_audit_page and internal.staff_audit_page (full
-- bodies): entries that internal.audit_action_needs_payments names are returned
-- only to staff who hold payments:view, in the items, the total and every
-- filter. The page's organisation entries name the organisation and what the
-- entry was about to staff who may open organisations (organisation:manage).
-- internal.audit_reason takes email addresses, phone numbers and ID numbers out
-- of the reasons staff typed for the added entries.
--
-- Only reads: no table, record, command, argument, result field, owner or grant
-- changes. Three internal helpers are new; no API role may run them.
-- ORDER: website first (merge and deploy), then apply straight after. The added
-- entries use new target types (setting, support_ticket, member_invitation,
-- phone_number, cost_alarm, organisation_registration), which the website
-- before that release refuses. The new website reads the log before and after.
-- It refuses with 55000 unless both views and both functions have their
-- reviewed definitions (or this update's).
-- Read-only preflight: ../preflight/20261223171000_complete_staff_audit_log.check.sql.
-- Rollback: ../rollback/20261223171000_complete_staff_audit_log.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare item record;
begin
  for item in select * from (values
    ('internal.get_frontend_staff_audit_page(jsonb)',(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.get_frontend_staff_audit_page(jsonb)')),array['eb8432ce7dcb17510868435a35562c50','a8e6215a584d4d16dcc5ab8c9e728500']),
    ('internal.staff_audit_page(jsonb)',(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.staff_audit_page(jsonb)')),array['444e420d9958b85e01271da2e31be420','f48598fe159ecac495f08a5e20b9dbdd']),
    ('private.frontend_staff_nonpayment_audit_events',md5(pg_get_viewdef(to_regclass('private.frontend_staff_nonpayment_audit_events'))),array['3688de42784c3d474c109138e263ecb5','50ba33a1826bc289b2fd7e8b63bbc6a1']),
    ('private.frontend_staff_audit_events',md5(pg_get_viewdef(to_regclass('private.frontend_staff_audit_events'))),array['79d4c93c1637629c23a46f077320addb','21ba2236d807ecba62438002ab3823a6'])
  ) v(name,body,allowed) loop
    if item.body is null or item.body<>all(item.allowed) then
      raise exception 'complete staff audit log precondition: % is not a reviewed body (%)',item.name,coalesce(item.body,'absent')
        using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.audit_reason(p_reason text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  -- A reason staff typed, as the audit log shows it: email addresses, phone
  -- numbers and 13-digit ID numbers are taken out. The record keeps them.
  select regexp_replace(regexp_replace(regexp_replace(p_reason,
    '[^[:space:]@<>()]+@[^[:space:]@<>()]+', '[email]', 'g'),
    '[0-9]{6}[ /-]?[0-9]{4}[ /-]?[0-9][ /-]?[0-9][ /-]?[0-9]', '[number]', 'g'),
    '(?<![0-9])(?![0-9]{2}[./-][0-9]{2}[./-][0-9]{4})([+][0-9]|(00)?27|0)([ ()./–-]{0,3}[0-9]){8,13}', '[number]', 'g');
$function$;
alter function internal.audit_reason(text) owner to postgres;
revoke all on function internal.audit_reason(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.audit_action_needs_payments(p_action text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The audit log entries shown only to staff with payments:view: money, and
  -- free, extra or restored posting places. Actions as the views name them.
  select p_action is null or p_action ~ ('^((payment|free_credit|lost_days|house_slot|slot_limit):'
    || '|partner:(commission|payout)_|organisation:invoice_|privacy:(credit_recorded|no_credit_due)$)');
$function$;
alter function internal.audit_action_needs_payments(text) owner to postgres;
revoke all on function internal.audit_action_needs_payments(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.audit_organisation_label(p_entry text, p_organisation uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- "Organisation: subject" for an organisation entry: the business, person's
  -- short name, programme, showcase or invoice it was about. An invitation
  -- names nobody (it would be an email address).
  select left(o.name, 50) || coalesce(': ' || left(coalesce(
      (select p.title from private.organisation_applications a join private.posts p on p.id = a.post_id where a.id = v.subject_id),
      (select coalesce(p.title, internal.profile_public_name(f.display_name)) from private.organisation_affiliations a
        left join private.posts p on p.id = a.post_id left join private.profiles f on f.account_id = a.account_id where a.id = v.subject_id),
      (select p.title from private.organisation_sponsorships s join private.posts p on p.id = s.post_id where s.id = v.subject_id),
      (select g.name from private.organisation_programmes g where g.id = v.subject_id),
      (select s.title from private.programme_showcases s where s.id = v.subject_id),
      (select i.invoice_number from private.customer_invoices i where i.id = v.subject_id),
      (select internal.profile_public_name(f.display_name) from private.organisation_registrations r
        join private.profiles f on f.account_id = r.applicant_id where r.id = v.subject_id),
      (select internal.profile_public_name(f.display_name) from private.profiles f where f.account_id = v.subject_id)
    ), 48), '')
  from private.organisations o
    left join private.organisation_events v on v.organisation_id = o.id 
      and v.id = case when starts_with(p_entry, 'organisation:') then substr(p_entry, 14)::uuid end
  where o.id = p_organisation;
$function$;
alter function internal.audit_organisation_label(text,uuid) owner to postgres;
revoke all on function internal.audit_organisation_label(text,uuid) from public, anon, authenticated, service_role;

create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
 SELECT 'moderation:'::text || m.id::text AS id,
    m.decided_at AS occurred_at,
    m.staff_id AS actor_id,
    m.post_id AS target_id,
    'post'::text AS target_type,
        CASE
            WHEN m.self_approved THEN 'post:self_approved'::text
            ELSE 'post:'::text || m.decision
        END AS action,
    m.reason
   FROM private.moderation_log m
UNION ALL
 SELECT 'evidence_access:'::text || e.id::text AS id,
    e.accessed_at AS occurred_at,
    e.staff_id AS actor_id,
    e.case_id AS target_id,
    'case'::text AS target_type,
    'evidence:read'::text AS action,
    e.purpose AS reason
   FROM private.evidence_access_log e
UNION ALL
 SELECT 'decision_proposed:'::text || d.id::text AS id,
    d.proposed_at AS occurred_at,
    d.proposed_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:proposed'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
UNION ALL
 SELECT 'decision_approved:'::text || d.id::text AS id,
    d.approved_at AS occurred_at,
    d.approved_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:approved'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
  WHERE d.approved_at IS NOT NULL
UNION ALL
 SELECT 'decision_withdrawn:'::text || d.id::text AS id,
    d.withdrawn_at AS occurred_at,
    d.withdrawn_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:withdrawn'::text AS action,
    d.withdrawal_reason AS reason
   FROM private.decisions d
  WHERE d.withdrawn_at IS NOT NULL
UNION ALL
 SELECT 'organisation:'::text || o.id::text AS id,
    o.created_at AS occurred_at,
    o.actor_id,
    o.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:'::text || o.action AS action,
    o.reason
   FROM private.organisation_events o
UNION ALL
 SELECT 'partner:'::text || p.id::text AS id,
    p.created_at AS occurred_at,
    p.actor_id,
    p.partner_id AS target_id,
    'partner'::text AS target_type,
    'partner:'::text || p.action AS action,
    p.reason
   FROM private.partner_events p
UNION ALL
 SELECT 'queue:'::text || q.id::text AS id,
    q.created_at AS occurred_at,
    q.actor_id,
    COALESCE(q.post_id, q.report_id) AS target_id,
        CASE
            WHEN q.post_id IS NULL THEN 'report'::text
            ELSE 'post'::text
        END AS target_type,
    'queue:'::text || q.event AS action,
    q.reason
   FROM private.queue_claim_events q
UNION ALL
 SELECT 'staff_granted:'::text || r.id::text AS id,
    r.granted_at AS occurred_at,
    r.granted_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:granted'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
UNION ALL
 SELECT 'staff_revoked:'::text || r.id::text AS id,
    r.revoked_at AS occurred_at,
    r.revoked_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:revoked'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
  WHERE r.revoked_at IS NOT NULL
UNION ALL
 SELECT 'governance_note:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'governance:'::text || g.action AS action,
    g.reason
   FROM private.frontend_governance_events g
     JOIN private.decisions d ON d.id = g.decision_id
UNION ALL
 SELECT 'feature_flag:'::text || f.id::text AS id,
    f.created_at AS occurred_at,
    f.actor_id,
    f.flag_id AS target_id,
    'feature_flag'::text AS target_type,
    'feature_flag:updated'::text AS action,
    f.reason
   FROM private.frontend_feature_flag_events f
UNION ALL
 SELECT 'evidence_claim:'::text || h.id::text AS id,
    h.created_at AS occurred_at,
    h.actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'queue:'::text || h.event AS action,
    h.reason
   FROM private.frontend_evidence_claim_events h
UNION ALL
 SELECT 'report_action:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.report_id AS target_id,
    'report'::text AS target_type,
    ('report:'::text || r.action) ||
        CASE r.status
            WHEN 'proposed'::text THEN '_proposed'::text
            WHEN 'emergency_applied'::text THEN '_emergency'::text
            ELSE ''::text
        END AS action,
    r.reason
   FROM private.frontend_report_action_receipts r
UNION ALL
 SELECT 'appeal_submit:'::text || a.id AS id,
    a.created_at AS occurred_at,
    a.appellant_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:submitted'::text AS action,
    NULL::text AS reason
   FROM private.frontend_appeals a
UNION ALL
 SELECT 'appeal_review:'::text || a.id AS id,
    a.resolved_at AS occurred_at,
    a.reviewer_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:'::text || a.status AS action,
    a.reviewer_rationale AS reason
   FROM private.frontend_appeals a
  WHERE a.resolved_at IS NOT NULL
UNION ALL
 SELECT 'restriction_lift:'::text || x.id AS id,
    x.lifted_at AS occurred_at,
    x.lifted_by AS actor_id,
    x.account_id AS target_id,
    'account'::text AS target_type,
    'restriction:lifted'::text AS action,
    x.lift_reason AS reason
   FROM private.frontend_account_restrictions x
  WHERE x.lifted_at IS NOT NULL
UNION ALL
 SELECT 'privacy_request:'::text || e.id AS id,
    e.occurred_at,
    e.actor_id,
    e.request_id AS target_id,
    'case'::text AS target_type,
    'privacy:'::text || e.action AS action,
    NULL::text AS reason
   FROM private.privacy_request_events e
UNION ALL
 SELECT 'staff_role_proposal:'::text || x.id AS id,
    x.created_at AS occurred_at,
    x.proposer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:proposed'::text AS action,
    x.reason
   FROM private.frontend_staff_role_changes x
  WHERE NOT x.direct_removal
UNION ALL
 SELECT 'staff_role_outcome:'::text || x.id AS id,
    x.decided_at AS occurred_at,
    x.reviewer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:'::text || x.status AS action,
    COALESCE(x.note, x.reason) AS reason
   FROM private.frontend_staff_role_changes x
  WHERE x.status <> 'proposed'::text
UNION ALL
 SELECT 'account_lookup:'::text || l.id::text AS id,
    l.looked_up_at AS occurred_at,
    l.staff_id AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'account:looked_up'::text AS action,
        CASE
            WHEN l.account_id IS NULL THEN 'No account found'::text
            ELSE NULL::text
        END AS reason
   FROM private.staff_account_lookups l
UNION ALL
 SELECT 'post_take_down:'::text || h.id::text AS id,
    h.applied_at AS occurred_at,
    h.actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:taken_down'::text AS action,
    h.reason
   FROM private.frontend_content_holds h
  WHERE NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts r
          WHERE r.id = h.id))
UNION ALL
 -- Records this update adds: member invitations. Never the email.
 SELECT 'member_invitation:'::text || i.id::text AS id,
    i.created_at AS occurred_at,
    i.actor_id,
    NULL::uuid AS target_id,
    'member_invitation'::text AS target_type,
    'member_invitation:'::text ||
        CASE i.action
            WHEN 'invite'::text THEN 'sent'::text
            WHEN 'renew'::text THEN 'renewed'::text
            ELSE 'withdrawn'::text
        END AS action,
    NULL::text AS reason
   FROM private.member_invitation_events i
UNION ALL
 -- How ID checks are decided, and who may sign up.
 SELECT 'identity_check_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'identity_check:mode_changed'::text AS action,
    replace(m.from_mode, '_'::text, ' '::text) || ' to '::text || replace(m.to_mode, '_'::text, ' '::text)
      || ': '::text || internal.audit_reason(m.reason) AS reason
   FROM private.identity_check_mode_events m
UNION ALL
 SELECT 'signup_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'signup:mode_changed'::text AS action,
    replace(m.from_mode, '_'::text, ' '::text) || ' to '::text || replace(m.to_mode, '_'::text, ' '::text)
      || ': '::text || internal.audit_reason(m.reason) AS reason
   FROM private.signup_mode_events m
UNION ALL
 -- One support ticket has many changes: its id and revision make the entry's id.
 SELECT 'support_ticket:'::text || md5(t.ticket_id::text || ':'::text || t.revision::text) AS id,
    t.created_at AS occurred_at,
    t.actor_id,
    t.ticket_id AS target_id,
    'support_ticket'::text AS target_type,
    'support_ticket:status_changed'::text AS action,
    'Status: '::text || replace(t.status, '_'::text, ' '::text) AS reason
   FROM private.support_ticket_events t
UNION ALL
 SELECT 'social_share:'::text || s.id::text AS id,
    s.recorded_at AS occurred_at,
    s.staff_id AS actor_id,
    s.post_id AS target_id,
    'post'::text AS target_type,
    'social_share:'::text || s.action AS action,
        CASE s.platform
            WHEN 'facebook'::text THEN 'Facebook'::text
            WHEN 'instagram'::text THEN 'Instagram'::text
            WHEN 'tiktok'::text THEN 'TikTok'::text
            WHEN 'youtube'::text THEN 'YouTube'::text
            ELSE s.platform
        END AS reason
   FROM private.social_share_posting_events s
UNION ALL
 -- A released phone number: who asked and who approved, once it is released.
 -- One release covers every ban row of the number. Never the number, nor the
 -- typed reason, which is about that number.
 -- The id is the moment of the request, so it stays when a person's account or
 -- one of the bans is gone. Only if another number was asked for at that same
 -- moment is it told apart by the ban's secret-keyed fingerprint.
 SELECT 'phone_release_'::text || v.step || ':'::text || n.release_key AS id,
        CASE v.step WHEN 'proposed'::text THEN n.release_proposed_at ELSE n.released_at END AS occurred_at,
        CASE v.step WHEN 'proposed'::text THEN n.release_proposed_by ELSE n.released_by END AS actor_id,
    NULL::uuid AS target_id,
    'phone_number'::text AS target_type,
    'phone_release:'::text || v.step AS action,
    NULL::text AS reason
   FROM ( SELECT md5(extract(epoch from b.release_proposed_at)::text
              || CASE WHEN EXISTS ( SELECT 1
                         FROM private.banned_phone_numbers o
                        WHERE o.release_proposed_at = b.release_proposed_at AND o.phone <> b.phone)
                   THEN ':'::text || min(b.identity_hmac) || ':'::text || b.phone
                   ELSE ''::text END) AS release_key,
            b.release_proposed_at, min(b.release_proposed_by::text)::uuid AS release_proposed_by,
            min(b.released_at) AS released_at, min(b.released_by::text)::uuid AS released_by
           FROM private.banned_phone_numbers b
          WHERE b.released_at IS NOT NULL
          GROUP BY b.phone, b.release_proposed_at) n
     CROSS JOIN ( VALUES ('proposed'::text), ('approved'::text)) v(step)
UNION ALL
 -- An ID accepted by one reviewer. With a second reviewer the decision's own
 -- entries above say it.
 SELECT 'identity_accepted:'::text || f.id::text AS id,
    f.reviewed_at AS occurred_at,
    f.reviewed_by AS actor_id,
    s.case_id AS target_id,
    'case'::text AS target_type,
    'verification:identity_accepted'::text AS action,
    NULL::text AS reason
   FROM private.accepted_identity_facts f
     JOIN private.verification_identity_submissions s ON s.id = f.submission_id
  WHERE f.reviewed_by IS NOT NULL AND f.decision_id IS NULL
UNION ALL
 -- An ID sent back or refused. The words written to the member stay out.
 SELECT 'verification_return:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.reviewer_id AS actor_id,
    r.case_id AS target_id,
    'case'::text AS target_type,
    'verification:'::text ||
        CASE r.decision WHEN 'rejected'::text THEN 'rejected'::text ELSE 'returned'::text END AS action,
    NULL::text AS reason
   FROM private.verification_return_requests r
UNION ALL
 -- A decided business check. One whose approval ended was approved first; one
 -- closed without a decision keeps the last reviewer's name and is not listed.
 SELECT 'business_check:'::text || c.id::text AS id,
    c.decided_at AS occurred_at,
    c.reviewed_by AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:'::text ||
        CASE WHEN c.status = 'rejected'::text THEN 'rejected'::text ELSE 'approved'::text END AS action,
        CASE c.kind WHEN 'seen'::text THEN 'Business viewing'::text ELSE 'Company registration'::text END AS reason
   FROM private.frontend_business_checks c
  WHERE c.reviewed_by IS NOT NULL AND c.decided_at IS NOT NULL
    AND (c.status = 'approved'::text OR c.revoked_at IS NOT NULL
      OR (c.status = 'rejected'::text AND c.reason_code IS DISTINCT FROM 'documents_expired'::text))
UNION ALL
 -- Staff ended an approval. Who did it is only in the message sent with it,
 -- which is removed after 30 days.
 SELECT 'business_check_ended:'::text || c.id::text AS id,
    c.revoked_at AS occurred_at,
    m.author_id AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:ended'::text AS action,
        CASE c.kind WHEN 'seen'::text THEN 'Business viewing'::text ELSE 'Company registration'::text END
        || CASE WHEN m.author_id IS NULL THEN '. The staff member is no longer on record'::text ELSE ''::text END AS reason
   FROM private.frontend_business_checks c
     LEFT JOIN LATERAL ( SELECT x.author_id
           FROM private.frontend_business_check_messages x
          WHERE x.check_id = c.id AND x.author_role = 'staff'::text AND x.created_at >= c.revoked_at
          ORDER BY x.created_at, x.id
         LIMIT 1) m ON true
  WHERE c.revoked_at IS NOT NULL
UNION ALL
 SELECT 'content_hold_release:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:hold_released'::text AS action,
    internal.audit_reason(h.release_reason) AS reason
   FROM private.frontend_content_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'legal_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.legal_holds h
UNION ALL
 SELECT 'legal_hold_released:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:released'::text AS action,
    NULL::text AS reason
   FROM private.legal_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'fraud_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.evidence_fraud_holds h
UNION ALL
 SELECT 'fraud_hold_closed:'::text || h.id::text AS id,
    h.closed_at AS occurred_at,
    h.closed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:closed'::text AS action,
    internal.audit_reason(h.close_reason) AS reason
   FROM private.evidence_fraud_holds h
  WHERE h.closed_by IS NOT NULL
UNION ALL
 SELECT 'cost_alarm:'::text || a.id::text AS id,
    a.acknowledged_at AS occurred_at,
    a.acknowledged_by AS actor_id,
    a.id AS target_id,
    'cost_alarm'::text AS target_type,
    'cost_alarm:acknowledged'::text AS action,
    replace(a.metric, '_'::text, ' '::text) || ', '::text || a.level || ', '::text || a.period AS reason
   FROM private.cost_alarms a
  WHERE a.acknowledged_by IS NOT NULL
UNION ALL
 -- An approved registration is already an organisation event.
 SELECT 'organisation_registration:'::text || r.id::text AS id,
    r.decided_at AS occurred_at,
    r.decided_by AS actor_id,
    r.id AS target_id,
    'organisation_registration'::text AS target_type,
    'organisation_registration:refused'::text AS action,
    internal.audit_reason(r.decision_reason) AS reason
   FROM private.organisation_registrations r
  WHERE r.status = 'refused'::text AND r.decided_by IS NOT NULL
UNION ALL
 -- That a staff note was added, never its words.
 SELECT 'organisation_note:'::text || n.id::text AS id,
    n.created_at AS occurred_at,
    n.author_id AS actor_id,
    n.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:note_added'::text AS action,
    NULL::text AS reason
   FROM private.organisation_notes n
UNION ALL
 -- Two events flagged as the same one, and that report's outcome.
 SELECT 'duplicate_flag:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.duplicate_created_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:duplicate_flagged'::text AS action,
    internal.audit_reason(r.description) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.duplicate_created_by IS NOT NULL
UNION ALL
 SELECT 'duplicate_flag_outcome:'::text || r.id::text AS id,
    r.resolved_at AS occurred_at,
    r.resolved_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:'::text || r.status AS action,
    internal.audit_reason(r.resolution_note) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.resolved_by IS NOT NULL
    AND NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts x
          WHERE x.report_id = r.id));
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public;

create or replace view private.frontend_staff_audit_events with (security_invoker=true) as
 SELECT frontend_staff_nonpayment_audit_events.id,
    frontend_staff_nonpayment_audit_events.occurred_at,
    frontend_staff_nonpayment_audit_events.actor_id,
    frontend_staff_nonpayment_audit_events.target_id,
    frontend_staff_nonpayment_audit_events.target_type,
    frontend_staff_nonpayment_audit_events.action,
    frontend_staff_nonpayment_audit_events.reason
   FROM private.frontend_staff_nonpayment_audit_events
UNION ALL
 SELECT 'payment:'::text || r.payment_id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.payment_id AS target_id,
    'payment'::text AS target_type,
    'payment:'::text || r.kind AS action,
    r.reason
   FROM private.frontend_payment_reversals r
UNION ALL
 SELECT 'payment_activation:'::text || a.payment_id::text AS id,
    a.created_at AS occurred_at,
    a.actor_id,
    a.payment_id AS target_id,
    'payment'::text AS target_type,
    'payment:activated'::text AS action,
    a.reason
   FROM private.payment_activations a
UNION ALL
 SELECT 'payment_refund_request:'::text || q.id::text AS id,
    q.requested_at AS occurred_at,
    q.requested_by AS actor_id,
    q.payment_id AS target_id,
    'payment'::text AS target_type,
    ('payment:'::text || q.kind) || '_recorded'::text AS action,
    (((q.reason_code || ' (Ozow '::text) || q.ozow_reference) || '): '::text) || q.reason AS reason
   FROM private.payment_refund_requests q
UNION ALL
 SELECT 'payment_refund_approved:'::text || q.id::text AS id,
    COALESCE(q.approved_at, q.applied_at) AS occurred_at,
    q.approved_by AS actor_id,
    q.payment_id AS target_id,
    'payment'::text AS target_type,
    ('payment:'::text || q.kind) || '_approved'::text AS action,
    (((q.reason_code || ' (Ozow '::text) || q.ozow_reference) || '): '::text) || q.reason AS reason
   FROM private.payment_refund_requests q
  WHERE q.approved_by IS NOT NULL
UNION ALL
 SELECT 'payment_refund_declined:'::text || q.id::text AS id,
    q.declined_at AS occurred_at,
    q.declined_by AS actor_id,
    q.payment_id AS target_id,
    'payment'::text AS target_type,
    ('payment:'::text || q.kind) || '_declined'::text AS action,
    q.decline_reason AS reason
   FROM private.payment_refund_requests q
  WHERE q.declined_by IS NOT NULL
UNION ALL
 SELECT 'payment_slot:'::text || l.id::text AS id,
    l.reversed_at AS occurred_at,
    l.reversed_by AS actor_id,
    l.payment_id AS target_id,
    'payment'::text AS target_type,
    'payment:slot_'::text || l.reversal_kind AS action,
    l.reversal_reason AS reason
   FROM private.payment_lines l
  WHERE l.reversed_by IS NOT NULL
UNION ALL
 SELECT 'payment_invoice_recorded:'::text || t.id::text AS id,
    t.recorded_at AS occurred_at,
    t.recorded_by AS actor_id,
    COALESCE(t.payment_id, t.id) AS target_id,
    'payment'::text AS target_type,
    'payment:invoice_recorded'::text AS action,
    (((((((('Bank transfer '::text || t.bank_reference) || ' cleared '::text) || to_char(t.cleared_on::timestamp without time zone, 'YYYY-MM-DD'::text)) || ' ('::text) || t.slots) || ' slots, '::text) || t.amount_received_cents) || ' cents): '::text) || t.reason AS reason
   FROM private.invoice_transfers t
UNION ALL
 SELECT 'payment_invoice_confirmed:'::text || t.id::text AS id,
    t.confirmed_at AS occurred_at,
    t.confirmed_by AS actor_id,
    t.payment_id AS target_id,
    'payment'::text AS target_type,
    'payment:invoice_confirmed'::text AS action,
    ('Bank transfer '::text || t.bank_reference) || ' confirmed'::text AS reason
   FROM private.invoice_transfers t
  WHERE t.confirmed_by IS NOT NULL
UNION ALL
 SELECT 'payment_invoice_declined:'::text || t.id::text AS id,
    t.declined_at AS occurred_at,
    t.declined_by AS actor_id,
    t.id AS target_id,
    'payment'::text AS target_type,
    'payment:invoice_declined'::text AS action,
    (('Bank transfer '::text || t.bank_reference) || ' declined: '::text) || t.decline_reason AS reason
   FROM private.invoice_transfers t
  WHERE t.declined_by IS NOT NULL
UNION ALL
 SELECT 'payment_invoice_expired:'::text || t.id::text AS id,
    COALESCE(t.expired_at, t.recorded_at + internal.invoice_transfer_expires_after()) AS occurred_at,
    NULL::uuid AS actor_id,
    t.id AS target_id,
    'payment'::text AS target_type,
    'payment:invoice_expired'::text AS action,
    ('Bank transfer '::text || t.bank_reference) || ' expired: not confirmed within 14 days of being recorded'::text AS reason
   FROM private.invoice_transfers t
  WHERE internal.invoice_transfer_expired(t.*)
UNION ALL
 SELECT 'payment_invoice_resolved:'::text || t.id::text AS id,
    t.resolved_at AS occurred_at,
    t.resolved_by AS actor_id,
    t.id AS target_id,
    'payment'::text AS target_type,
    'payment:invoice_expired_resolved'::text AS action,
    (((('Bank transfer '::text || t.bank_reference) || ' expired, resolved: '::text) ||
        CASE t.resolution
            WHEN 'returned'::text THEN 'money returned outside VerifyMzansi'::text
            ELSE 'money never arrived'::text
        END) || ': '::text) || t.resolution_reason AS reason
   FROM private.invoice_transfers t
  WHERE t.resolved_by IS NOT NULL
UNION ALL
 SELECT 'customer_invoice_issued:'::text || i.id::text AS id,
    i.issued_at AS occurred_at,
    i.issued_by AS actor_id,
    i.id AS target_id,
    'payment'::text AS target_type,
    'payment:customer_invoice_issued'::text AS action,
    (((((('Invoice '::text || i.invoice_number) || ' ('::text) || i.slots) || ' slots, '::text) || i.total_cents) || ' cents): '::text) || i.issue_reason AS reason
   FROM private.customer_invoices i
UNION ALL
 SELECT 'customer_invoice_voided:'::text || i.id::text AS id,
    i.voided_at AS occurred_at,
    i.voided_by AS actor_id,
    i.id AS target_id,
    'payment'::text AS target_type,
    'payment:customer_invoice_voided'::text AS action,
    (('Invoice '::text || i.invoice_number) || ' voided: '::text) || i.void_reason AS reason
   FROM private.customer_invoices i
  WHERE i.voided_by IS NOT NULL
UNION ALL
 SELECT 'identity_disclosure:'::text || d.id::text AS id,
    d.opened_at AS occurred_at,
    d.opened_by AS actor_id,
        CASE
            WHEN cardinality(d.subject_ids) = 1 THEN d.subject_ids[1]
            ELSE NULL::uuid
        END AS target_id,
    'account'::text AS target_type,
    'identity:disclosure_'::text || d.outcome AS action,
    (((((('D-'::text || lpad(d.number::text, GREATEST(4, length(d.number::text)), '0'::text)) || ': '::text) ||
        CASE d.request_type
            WHEN 'subpoena'::text THEN 'subpoena'::text
            WHEN 'court_order'::text THEN 'court order'::text
            WHEN 'search_warrant'::text THEN 'search warrant'::text
            WHEN 'urgent_life_risk'::text THEN 'urgent police request, a life at risk'::text
            WHEN 'warrant'::text THEN 'warrant'::text
            WHEN 'police_case'::text THEN 'police request'::text
            WHEN 'regulator'::text THEN 'regulator request'::text
            ELSE 'other request'::text
        END) || ' '::text) || d.request_reference) || ', searched by '::text) || replace(d.lookup_kind, '_'::text, ' '::text) AS reason
   FROM private.identity_disclosures d
UNION ALL
 SELECT (('identity_disclosure_'::text || e.kind) || ':'::text) || e.id::text AS id,
    e.occurred_at,
    e.staff_id AS actor_id,
    COALESCE(e.subject_id,
        CASE
            WHEN cardinality(d.subject_ids) = 1 THEN d.subject_ids[1]
            ELSE NULL::uuid
        END) AS target_id,
    'account'::text AS target_type,
    'identity:disclosure_'::text || e.kind AS action,
    (('D-'::text || lpad(d.number::text, GREATEST(4, length(d.number::text)), '0'::text)) || ' '::text) || replace(e.kind, '_'::text, ' '::text) AS reason
   FROM private.identity_disclosure_events e
     JOIN private.identity_disclosures d ON d.id = e.disclosure_id
UNION ALL
 -- Records this update adds. They concern paid or free posting places, so
 -- internal.audit_action_needs_payments covers them all.
 SELECT 'free_credit:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    'free_credit:'::text || g.action AS action,
    g.posts::text || CASE g.posts WHEN 1 THEN ' post, '::text ELSE ' posts, '::text END
      || g.days::text || CASE g.days WHEN 1 THEN ' day: '::text ELSE ' days: '::text END
      || internal.audit_reason(g.reason) AS reason
   FROM private.free_credit_events g
     JOIN private.entitlements e ON e.id = g.entitlement_id
UNION ALL
 -- One request adds the days to each running term of one member.
 SELECT 'lost_days:'::text || d.request_id::text AS id,
    min(d.created_at) AS occurred_at,
    d.actor_id,
    min(e.owner_id::text)::uuid AS target_id,
    'account'::text AS target_type,
    'lost_days:added'::text AS action,
    d.days::text || CASE d.days WHEN 1 THEN ' day: '::text ELSE ' days: '::text END
      || internal.audit_reason(d.reason) AS reason
   FROM private.lost_day_additions d
     JOIN private.entitlements e ON e.id = d.entitlement_id
  GROUP BY d.request_id, d.actor_id, d.days, d.reason
UNION ALL
 -- An ended house slot has no recorded person.
 SELECT 'house_slot:'::text || h.id::text AS id,
    h.recorded_at AS occurred_at,
    h.approved_by AS actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    'house_slot:'::text || h.action AS action,
    CASE WHEN h.self_granted THEN 'Own slot. '::text ELSE ''::text END || internal.audit_reason(h.reason) AS reason
   FROM private.house_slot_events h
     JOIN private.entitlements e ON e.id = h.entitlement_id
UNION ALL
 SELECT 'slot_limit_raised:'::text || l.id::text AS id,
    l.granted_at AS occurred_at,
    l.granted_by AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'slot_limit:raised'::text AS action,
    'Up to '::text || l.slot_limit::text || ' slots: '::text || internal.audit_reason(l.reason) AS reason
   FROM private.individual_slot_limits l
UNION ALL
 SELECT 'slot_limit_ended:'::text || l.id::text AS id,
    l.revoked_at AS occurred_at,
    l.revoked_by AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'slot_limit:ended'::text AS action,
    internal.audit_reason(l.revoke_reason) AS reason
   FROM private.individual_slot_limits l
  WHERE l.revoked_by IS NOT NULL
    -- Not when the same step set a new limit, which is listed itself.
    AND NOT EXISTS ( SELECT 1
           FROM private.individual_slot_limits n
          WHERE n.identity_hmac = l.identity_hmac AND n.id <> l.id
            AND n.granted_at > l.granted_at AND n.granted_at <= l.revoked_at)
UNION ALL
 -- A package invoice request. One issued without a second person is already
 -- listed as the invoice.
 SELECT 'package_invoice_prepared:'::text || r.id::text AS id,
    r.prepared_at AS occurred_at,
    r.prepared_by AS actor_id,
    r.id AS target_id,
    'payment'::text AS target_type,
    'payment:package_invoice_prepared'::text AS action,
    internal.audit_reason(r.staff_reason) AS reason
   FROM private.package_invoice_requests r
  WHERE r.prepared_by IS NOT NULL AND (r.status <> 'issued'::text OR r.approved_by IS NOT NULL)
UNION ALL
 SELECT 'package_invoice_approved:'::text || r.id::text AS id,
    r.approved_at AS occurred_at,
    r.approved_by AS actor_id,
    r.id AS target_id,
    'payment'::text AS target_type,
    'payment:package_invoice_approved'::text AS action,
    NULL::text AS reason
   FROM private.package_invoice_requests r
  WHERE r.approved_by IS NOT NULL
UNION ALL
 SELECT 'package_invoice_declined:'::text || r.id::text AS id,
    r.closed_at AS occurred_at,
    r.closed_by AS actor_id,
    r.id AS target_id,
    'payment'::text AS target_type,
    'payment:package_invoice_declined'::text AS action,
    internal.audit_reason(r.close_reason) AS reason
   FROM private.package_invoice_requests r
  WHERE r.closed_by IS NOT NULL
UNION ALL
 -- A refund staff closed because it never reached Ozow.
 SELECT 'payment_refund_closed:'::text || q.id::text AS id,
    q.failed_at AS occurred_at,
    q.closed_by AS actor_id,
    q.payment_id AS target_id,
    'payment'::text AS target_type,
    'payment:refund_closed'::text AS action,
    internal.audit_reason(q.close_reason) AS reason
   FROM private.payment_refund_requests q
  WHERE q.closed_by IS NOT NULL;
alter view private.frontend_staff_audit_events owner to postgres;
revoke all on private.frontend_staff_audit_events from public;

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_audit_page(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('audit:view');page_number integer:=1;amount integer:=50;
  prefix text;kind text;by_actor uuid;target uuid;from_at timestamptz;to_at timestamptz;query_text text;rows jsonb;total bigint;k text;
  sees_payments boolean;opens_organisations boolean;
begin
  -- What this role may see here, read from the role itself: asking
  -- internal.staff_actor would refuse a governor or could want a newer code.
  select coalesce(bool_or(c.capability='payments:view'),false),coalesce(bool_or(c.capability='organisation:manage'),false)
    into sees_payments,opens_organisations
    from private.staff_roles r join private.staff_capabilities c on c.role=r.role where r.user_id=actor and r.revoked_at is null;
  if p_request is null or jsonb_typeof(p_request)<>'object' or octet_length(p_request::text)>4096
    or exists(select 1 from jsonb_object_keys(p_request) x where x not in('page','action','type','actor','target','from','to','q')) then
    raise exception 'valid audit filters required' using errcode='22023';end if;
  for k in select jsonb_object_keys(p_request) loop
    if k<>'page' and jsonb_typeof(p_request->k)<>'string' then raise exception 'invalid audit filter type' using errcode='22023';end if;
  end loop;
  if p_request ? 'page' then
    if jsonb_typeof(p_request->'page')<>'number' or p_request->>'page' !~ '^[1-9][0-9]{0,5}$' then raise exception 'valid audit page required' using errcode='22023';end if;
    page_number:=(p_request->>'page')::integer;
    if page_number>100000 then raise exception 'audit page limit exceeded' using errcode='22023';end if;
  end if;
  if p_request ? 'action' then
    prefix:=lower(p_request->>'action');
    if prefix !~ '^[a-z0-9_:]{1,80}$' then raise exception 'valid action prefix required' using errcode='22023';end if;
  end if;
  if p_request ? 'type' then
    kind:=lower(p_request->>'type');
    if kind !~ '^[a-z0-9_]{1,80}$' then raise exception 'valid target type required' using errcode='22023';end if;
  end if;
  if p_request ? 'actor' then by_actor:=(p_request->>'actor')::uuid;end if;
  if p_request ? 'target' then target:=(p_request->>'target')::uuid;end if;
  if p_request ? 'from' then
    if p_request->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'valid audit date required' using errcode='22023';end if;
    from_at:=(p_request->>'from')::date::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if p_request ? 'to' then
    if p_request->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'valid audit date required' using errcode='22023';end if;
    to_at:=((p_request->>'to')::date+1)::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if from_at is not null and to_at is not null and from_at>=to_at then raise exception 'ordered audit dates required' using errcode='22023';end if;
  if p_request ? 'q' then
    query_text:=lower(btrim(p_request->>'q'));
    if length(query_text) not between 1 and 100 then raise exception 'bounded audit search required' using errcode='22023';end if;
  end if;
  with filtered as materialized(
    select e.* from private.frontend_staff_audit_events e
    where (prefix is null or starts_with(replace(e.action,':','_'),replace(prefix,':','_'))) and (kind is null or e.target_type=kind)
      and (by_actor is null or e.actor_id=by_actor) and (target is null or e.target_id=target)
      and (from_at is null or e.occurred_at>=from_at) and (to_at is null or e.occurred_at<to_at)
      and (query_text is null or position(query_text in lower(coalesce(e.reason,'')))>0)
      and (sees_payments or not internal.audit_action_needs_payments(e.action))
  ), visible as(select * from filtered order by occurred_at desc,id desc limit amount offset (page_number-1)*amount)
  select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
    'id',e.id,'occurred_at',e.occurred_at,'actor_id',e.actor_id,'actor_name',internal.profile_public_name(p.display_name),
    'target_id',e.target_id,'target_type',e.target_type,'action',replace(e.action,':','_'),'reason',e.reason,
    'target_label',case e.target_type
      when 'post' then (select x.title from private.posts x where x.id=e.target_id)
      when 'account' then (select internal.profile_public_name(x.display_name) from private.profiles x where x.account_id=e.target_id)
      when 'organisation' then case when opens_organisations then internal.audit_organisation_label(e.id,e.target_id) end
      when 'organisation_registration' then case when opens_organisations then
        (select left(x.name,100) from private.organisation_registrations x where x.id=e.target_id) end
    end) order by e.occurred_at desc,e.id desc)
    from visible e left join private.profiles p on p.account_id=e.actor_id),'[]'::jsonb) into total,rows;
  perform internal.staff_actor('audit:view');
  return jsonb_build_object('account_id',actor,'page',page_number,'limit',amount,'total',total,'items',rows);
end$function$;
alter function internal.get_frontend_staff_audit_page(jsonb) owner to postgres;
revoke all on function internal.get_frontend_staff_audit_page(jsonb) from public;
grant execute on function internal.get_frontend_staff_audit_page(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.staff_audit_page(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid:=internal.staff_actor('audit:view');
  amount integer:=25; before_at timestamptz; before_id text;
  action_filter text; actor_filter uuid; target_filter uuid;
  from_at timestamptz; to_at timestamptz; query_text text; output jsonb; input_key text;
  sees_payments boolean;
begin
  -- As internal.get_frontend_staff_audit_page: payment entries only for staff
  -- with payments:view.
  sees_payments:=exists(select 1 from private.staff_roles r join private.staff_capabilities c on c.role=r.role
    where r.user_id=actor and r.revoked_at is null and c.capability='payments:view');
  if p_request is null or jsonb_typeof(p_request)<>'object' or octet_length(p_request::text)>4096
    or exists(select 1 from jsonb_object_keys(p_request) k where k not in
      ('limit','before_at','before_id','action','actor','target','from','to','q')) then
    raise exception 'invalid staff audit request' using errcode='22023';
  end if;
  for input_key in select jsonb_object_keys(p_request) loop
    if input_key<>'limit' and jsonb_typeof(p_request->input_key)<>'string' then
      raise exception 'invalid staff audit field type' using errcode='22023';
    end if;
  end loop;
  if p_request ? 'limit' then
    if jsonb_typeof(p_request->'limit')<>'number' or p_request->>'limit' !~ '^[0-9]{1,3}$' then
      raise exception 'invalid audit limit' using errcode='22023';
    end if;
    amount:=(p_request->>'limit')::integer;
    if amount not between 1 and 100 then raise exception 'invalid audit limit' using errcode='22023'; end if;
  end if;
  if (p_request ? 'before_at')<>(p_request ? 'before_id') then
    raise exception 'complete audit cursor required' using errcode='22023';
  end if;
  if p_request ? 'before_at' then
    if jsonb_typeof(p_request->'before_at')<>'string' or jsonb_typeof(p_request->'before_id')<>'string'
      or p_request->>'before_id' !~ '^[a-z_]+:[a-zA-Z0-9-]{1,40}$' then
      raise exception 'invalid audit cursor' using errcode='22023';
    end if;
    before_at:=(p_request->>'before_at')::timestamptz; before_id:=p_request->>'before_id';
  end if;
  if p_request ? 'action' then
    if jsonb_typeof(p_request->'action')<>'string' or p_request->>'action' !~ '^[a-z_]+(:[a-z_]+)?$'
      or length(p_request->>'action')>100 then raise exception 'invalid audit action' using errcode='22023'; end if;
    action_filter:=p_request->>'action';
  end if;
  if p_request ? 'actor' then actor_filter:=(p_request->>'actor')::uuid; end if;
  if p_request ? 'target' then target_filter:=(p_request->>'target')::uuid; end if;
  if p_request ? 'from' then
    if p_request->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid audit date' using errcode='22023'; end if;
    from_at:=(p_request->>'from')::date::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if p_request ? 'to' then
    if p_request->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid audit date' using errcode='22023'; end if;
    to_at:=((p_request->>'to')::date+1)::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if from_at is not null and to_at is not null and from_at>=to_at then
    raise exception 'invalid audit date range' using errcode='22023';
  end if;
  if p_request ? 'q' then
    if jsonb_typeof(p_request->'q')<>'string' or length(p_request->>'q') not between 1 and 100 then
      raise exception 'invalid audit search' using errcode='22023';
    end if;
    query_text:=lower(p_request->>'q');
  end if;
  with events as (
    select 'moderation:'||m.id::text id,m.decided_at occurred_at,m.staff_id actor_id,
      m.post_id target_id,'post'::text target_type,'post:'||m.decision action,m.reason
      from private.moderation_log m
    union all select 'evidence_access:'||e.id::text,e.accessed_at,e.staff_id,e.case_id,'case','evidence:read',e.purpose
      from private.evidence_access_log e
    union all select 'decision_proposed:'||d.id::text,d.proposed_at,d.proposed_by,d.case_id,'case','decision:proposed',null::text
      from private.decisions d
    union all select 'decision_approved:'||d.id::text,d.approved_at,d.approved_by,d.case_id,'case','decision:approved',null::text
      from private.decisions d where d.approved_at is not null
    union all select 'decision_withdrawn:'||d.id::text,d.withdrawn_at,d.withdrawn_by,d.case_id,'case','decision:withdrawn',d.withdrawal_reason
      from private.decisions d where d.withdrawn_at is not null
    union all select 'organisation:'||o.id::text,o.created_at,o.actor_id,o.organisation_id,'organisation','organisation:'||o.action,o.reason
      from private.organisation_events o
    union all select 'partner:'||p.id::text,p.created_at,p.actor_id,p.partner_id,'partner','partner:'||p.action,p.reason
      from private.partner_events p
    union all select 'queue:'||q.id::text,q.created_at,q.actor_id,coalesce(q.post_id,q.report_id),
      case when q.post_id is null then 'report' else 'post' end,'queue:'||q.event,q.reason
      from private.queue_claim_events q
    union all select 'staff_granted:'||r.id::text,r.granted_at,r.granted_by,r.user_id,'account','staff:granted',null::text
      from private.staff_roles r
    union all select 'staff_revoked:'||r.id::text,r.revoked_at,r.revoked_by,r.user_id,'account','staff:revoked',null::text
      from private.staff_roles r where r.revoked_at is not null
  ), page as (
    select e.* from events e
    where (before_at is null or (e.occurred_at,e.id)<(before_at,before_id))
      and (action_filter is null or starts_with(e.action,action_filter))
      and (actor_filter is null or e.actor_id=actor_filter)
      and (target_filter is null or e.target_id=target_filter)
      and (from_at is null or e.occurred_at>=from_at) and (to_at is null or e.occurred_at<to_at)
      and (query_text is null or position(query_text in lower(coalesce(e.reason,'')))>0)
      and (sees_payments or not internal.audit_action_needs_payments(e.action))
    order by e.occurred_at desc,e.id desc limit amount+1
  ), visible as (select * from page order by occurred_at desc,id desc limit amount)
  select jsonb_build_object('version',1,
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'occurred_at',e.occurred_at,'actor_id',e.actor_id,'actor_name',internal.profile_public_name(p.display_name),
      'target_id',e.target_id,'target_type',e.target_type,'action',e.action,'reason',e.reason)
      order by e.occurred_at desc,e.id desc)
      from visible e left join private.profiles p on p.account_id=e.actor_id),'[]'::jsonb),
    'next_cursor',case when (select count(*) from page)>amount then
      (select jsonb_build_object('before_at',occurred_at,'before_id',id)
       from visible order by occurred_at,id limit 1) else null end) into output;
  return output;
end;
$function$;
alter function internal.staff_audit_page(jsonb) owner to postgres;
revoke all on function internal.staff_audit_page(jsonb) from public;
grant execute on function internal.staff_audit_page(jsonb) to authenticated;

commit;
