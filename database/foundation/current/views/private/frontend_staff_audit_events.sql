-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create view private.frontend_staff_audit_events with (security_invoker=true) as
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
 SELECT 'free_credit:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    'free_credit:'::text || g.action AS action,
    (((g.posts::text ||
        CASE g.posts
            WHEN 1 THEN ' post, '::text
            ELSE ' posts, '::text
        END) || g.days::text) ||
        CASE g.days
            WHEN 1 THEN ' day: '::text
            ELSE ' days: '::text
        END) || internal.audit_reason(g.reason) AS reason
   FROM private.free_credit_events g
     JOIN private.entitlements e ON e.id = g.entitlement_id
UNION ALL
 SELECT 'lost_days:'::text || d.request_id::text AS id,
    min(d.created_at) AS occurred_at,
    d.actor_id,
    min(e.owner_id::text)::uuid AS target_id,
    'account'::text AS target_type,
    'lost_days:added'::text AS action,
    (d.days::text ||
        CASE d.days
            WHEN 1 THEN ' day: '::text
            ELSE ' days: '::text
        END) || internal.audit_reason(d.reason) AS reason
   FROM private.lost_day_additions d
     JOIN private.entitlements e ON e.id = d.entitlement_id
  GROUP BY d.request_id, d.actor_id, d.days, d.reason
UNION ALL
 SELECT 'house_slot:'::text || h.id::text AS id,
    h.recorded_at AS occurred_at,
    h.approved_by AS actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    'house_slot:'::text || h.action AS action,
        CASE
            WHEN h.self_granted THEN 'Own slot. '::text
            ELSE ''::text
        END || internal.audit_reason(h.reason) AS reason
   FROM private.house_slot_events h
     JOIN private.entitlements e ON e.id = h.entitlement_id
UNION ALL
 SELECT 'slot_limit_raised:'::text || l.id::text AS id,
    l.granted_at AS occurred_at,
    l.granted_by AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'slot_limit:raised'::text AS action,
    (('Up to '::text || l.slot_limit::text) || ' slots: '::text) || internal.audit_reason(l.reason) AS reason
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
  WHERE l.revoked_by IS NOT NULL AND NOT (EXISTS ( SELECT 1
           FROM private.individual_slot_limits n
          WHERE n.identity_hmac = l.identity_hmac AND n.id <> l.id AND n.granted_at > l.granted_at AND n.granted_at <= l.revoked_at))
UNION ALL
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
