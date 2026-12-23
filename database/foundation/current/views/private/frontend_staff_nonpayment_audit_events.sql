-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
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
 SELECT 'identity_check_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'identity_check:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.identity_check_mode_events m
UNION ALL
 SELECT 'signup_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'signup:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.signup_mode_events m
UNION ALL
 SELECT 'support_ticket:'::text || md5((t.ticket_id::text || ':'::text) || t.revision::text) AS id,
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
 SELECT (('phone_release_'::text || v.step) || ':'::text) || n.release_key AS id,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_at
            ELSE n.released_at
        END AS occurred_at,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_by
            ELSE n.released_by
        END AS actor_id,
    NULL::uuid AS target_id,
    'phone_number'::text AS target_type,
    'phone_release:'::text || v.step AS action,
    NULL::text AS reason
   FROM ( SELECT md5(EXTRACT(epoch FROM b.release_proposed_at)::text ||
                CASE
                    WHEN (EXISTS ( SELECT 1
                       FROM private.banned_phone_numbers o
                      WHERE o.release_proposed_at = b.release_proposed_at AND o.phone <> b.phone)) THEN ((':'::text || min(b.identity_hmac)) || ':'::text) || b.phone
                    ELSE ''::text
                END) AS release_key,
            b.release_proposed_at,
            min(b.release_proposed_by::text)::uuid AS release_proposed_by,
            min(b.released_at) AS released_at,
            min(b.released_by::text)::uuid AS released_by
           FROM private.banned_phone_numbers b
          WHERE b.released_at IS NOT NULL
          GROUP BY b.phone, b.release_proposed_at) n
     CROSS JOIN ( VALUES ('proposed'::text), ('approved'::text)) v(step)
UNION ALL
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
 SELECT 'verification_return:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.reviewer_id AS actor_id,
    r.case_id AS target_id,
    'case'::text AS target_type,
    'verification:'::text ||
        CASE r.decision
            WHEN 'rejected'::text THEN 'rejected'::text
            ELSE 'returned'::text
        END AS action,
    NULL::text AS reason
   FROM private.verification_return_requests r
UNION ALL
 SELECT 'business_check:'::text || c.id::text AS id,
    c.decided_at AS occurred_at,
    c.reviewed_by AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:'::text ||
        CASE
            WHEN c.status = 'rejected'::text THEN 'rejected'::text
            ELSE 'approved'::text
        END AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END AS reason
   FROM private.frontend_business_checks c
  WHERE c.reviewed_by IS NOT NULL AND c.decided_at IS NOT NULL AND (c.status = 'approved'::text OR c.revoked_at IS NOT NULL OR c.status = 'rejected'::text AND c.reason_code IS DISTINCT FROM 'documents_expired'::text)
UNION ALL
 SELECT 'business_check_ended:'::text || c.id::text AS id,
    c.revoked_at AS occurred_at,
    m.author_id AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:ended'::text AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END ||
        CASE
            WHEN m.author_id IS NULL THEN '. The staff member is no longer on record'::text
            ELSE ''::text
        END AS reason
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
    (((replace(a.metric, '_'::text, ' '::text) || ', '::text) || a.level) || ', '::text) || a.period AS reason
   FROM private.cost_alarms a
  WHERE a.acknowledged_by IS NOT NULL
UNION ALL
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
 SELECT 'organisation_note:'::text || n.id::text AS id,
    n.created_at AS occurred_at,
    n.author_id AS actor_id,
    n.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:note_added'::text AS action,
    NULL::text AS reason
   FROM private.organisation_notes n
UNION ALL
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
  WHERE r.report_origin = 'staff'::text AND r.resolved_by IS NOT NULL AND NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts x
          WHERE x.report_id = r.id));
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public;
