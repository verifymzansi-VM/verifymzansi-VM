-- Sponsors and institutions (launch checklist items 36, 46, 88 and 82).
-- Expand only: no command, argument or table is removed or renamed; the old
-- tag wording columns and the 'affiliate' type stay but are no longer read
-- (removed in a later contract step).
--
-- 1. Organisations decide alone. internal.organisation_actor no longer lets
--    staff with organisation:manage act for an organisation (decide, remove,
--    sponsor, end a place); only an ID-reviewed administrator of that
--    organisation passes. Staff keep their own reads, suspend and ban.
-- 2. No self-approval. internal.org_decide_application refuses (PT403
--    self_approval) when the applicant is the deciding administrator or
--    shares their accepted ID review; a decline needs a reason of 5 to 500
--    characters; approving needs the applicant's accepted ID review.
-- 3. Invitations. internal.preview_organisation_invite adds purpose and
--    for_you (the server compares the signed-in member's confirmed email with
--    the invited one; the page sees only the masked address).
--    private.organisation_invites gains purpose ('admin' or 'business'): an
--    organisation administrator makes a single-use business invitation link
--    for 14 days (execute_frontend_organisation_action 'invite_business'),
--    answered with the new api.join_organisation_by_invite (consent and the
--    organisation's approval in one step, after the member's ID review, never
--    for the organisation's own administrators).
-- 4. One link per business, every section. private.organisation_affiliations
--    gains account_id (backfilled from the post's owner; two active links of
--    one account to one organisation become one) and member_until; post_id
--    is now the post the business applied from (none for an invitation) and
--    is cleared when that post is deleted. Requests come from listings,
--    businesses and events, only after the member's ID review (PT412
--    verification_required), one open request per business. Sponsored places
--    are in the section of the post they fund.
-- 5. The tag rule (internal.organisation_tag_visible), used by the badges,
--    the organisation filter in search, the organisation page, the directory
--    counts and the report: the owner's active link before its "member until"
--    day, the organisation listed, and the post funded now by the member's
--    own paid place (single slot or package, paid, running) or by that
--    organisation's own sponsored place. Never on the free 7-day post, free
--    credits, staff grants or house slots. It never orders results. Fixed
--    wording: "Member of {organisation}", "Part of the {programme} programme",
--    "Supported by {organisation}" (internal.affiliation_label(text,text,text)).
-- 6. Notice period. A sponsored place that ends (business removed or left,
--    programme ended) stops tagging at once and its post stays live to the
--    end of its current 30 days; the sweep then releases it. A suspended
--    programme or an unavailable owner still ends places at once.
-- 7. Members. api.leave_organisation; the organisation sets "member until"
--    (set_member_until); the sweep ends memberships on that day and emails
--    the business 14 days before, once. The business's workspace shows each
--    link's status, reason, "member until" and whether it can leave.
-- 8. The agreement. execute_frontend_organisation_action 'accept_agreement'
--    records the sponsor or institution agreement; internal.organisation_listed
--    now also needs it, so an organisation made earlier is not listed until
--    it accepts. staff update_organisation records the authority check
--    (authority_check_note: who, when, how), refuses a new founding pilot,
--    and ignores the old tag wording keys.
-- 9. Sole owner. close_my_account refuses (PT409 sole_organisation_owner)
--    while the member is the only owner of an organisation that has not
--    ended; removing the only owner hands ownership to the longest-serving
--    other administrator, or is refused with none; a staff-ordered erasure
--    suspends such an organisation instead of waiting.
-- 10. Report version 1: api.get_organisation_report, counts only.
-- 12. Sponsor invoices. api.issue_organisation_invoice (staff,
--    payments:refund): 10, 25, 50, 100 or 250 places for 90 or 180 days at
--    R150 per place per 30 days (catalogue row sponsor_place v1), against a
--    purchase order, in the same invoice numbers, up to R250,000
--    (customer_invoices.organisation_id, purchase_order).
--    api.mark_organisation_invoice_paid (staff, payments:confirm_transfer,
--    not the issuer, with their own accepted ID review, as for an account's
--    payment): the bank transfer's reference, date and who marked it
--    are kept with an invoice payment (no account); the places and the end
--    date switch on. Account invoices and payments are unchanged.
-- 13. Institution self-registration (private.organisation_registrations):
--    api.register_institution (an ID-reviewed member, one letter on
--    letterhead stored as private evidence), staff's
--    api.get_staff_organisation_registrations,
--    api.decide_organisation_registration (approval creates a "membership
--    only" organisation with the applicant as owner; a refusal needs a
--    reason) and api.authorize_registration_letter (logged in
--    evidence_access_log) with the service's api.registration_letter_object
--    to open the letter. The letter's case is its own evidence case kind,
--    'registration', so it never counts as a business check waiting. Email
--    kind organisation_registration_decided.
-- 14. Erasure and retention: internal.erase_closed_account also deletes the
--    member's organisation links and registrations (closing an open letter
--    case); a registration's link to its letter case clears when
--    verification retention deletes the case. Who accepted an agreement,
--    checked authority or decided a registration clears when that account is
--    removed; the time and the record stay.
-- 11. Emails: outbox kinds organisation_application_received,
--    organisation_application_decided, organisation_membership_ended,
--    organisation_membership_ending and organisation_registration_decided (claim_supported_notification_outbox
--    gains the organisation's name, decision, reason and date).
--
-- ORDER: apply-first (it adds API commands). Before applying, confirm that
-- production holds no organisation (private.organisations and
-- private.organisation_affiliations both empty): the live website's strict
-- readers of the affiliation workspace and the organisation console would
-- otherwise see new fields; with any row, apply straight after the website
-- release instead.
-- It refuses with 55000 unless every replaced function has its reviewed body,
-- or the update is already fully in place.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.accept_organisation_invite(text)', 'bd1fd434c6b4bc0ec1c800aef3a0d517', '914c305fd9a1ae7e76715960d790c28b'),
      ('internal.affiliation_sponsorship_rules()', '3d4ba07eddcb3b006521e85055b8fd75', '472e694418bde8d9ed4222c782a914cb'),
      ('internal.apply_to_organisation(uuid,uuid,uuid,text,text,boolean,boolean)', '7af3577fc5b3aa570657f895e5714676', '8e5820594296d929c66c8f58f11047f6'),
      ('internal.claim_supported_notification_outbox(text[],integer)', '9db1592d57267bb54e9b34004c8cad6f', '3c728ba9c201a832a98bf030fce1e692'),
      ('internal.close_my_account()', 'facbf3edc7f84a683ce3bf722090c7b6', '621478f3e7dabb4b2a55e4509b457294'),
      ('internal.customer_invoice_dto(private.customer_invoices,uuid)', 'b322c8309ff009f5ef969862b4b77d89', 'f9a4da8c06a5e13196d359d4f7612e5a'),
      ('internal.customer_invoice_guard()', '26e0cb1b12908994f379d2d7d10e91ec', '5a96b02025b32093462c900a8309bed6'),
      ('internal.erase_closed_account(uuid,text)', '1e8253098e47fd6773f8b9298cc9f722', '4ea5aedb2d558311a078dde54f93d402'),
      ('internal.execute_frontend_organisation_action(uuid,uuid,text,text,text)', 'f83c26cf2ae8a8bc634929f7661b2b56', 'cd16ce9a1c64632d2fcb662ab35aeba9'),
      ('internal.finish_sponsorship(uuid,text,text,uuid)', '94573a2511a82fda459c224903e6ed90', '5c0b61d24deeec216ee4c54440315d98'),
      ('internal.frontend_privacy_export_data(uuid)', '0ddcef84e7abeef43fa2509a31d6a298', '6f3ddf9c21b43378c4026790522dee7d'),
      ('internal.get_frontend_affiliation_workspace(text)', '94bfa8ab96353444242479df8a3487f5', '259cf6b0f5509525f2ade519bb2d931e'),
      ('internal.get_frontend_organisation_dashboard(text)', '50c7ba8869e2fc3f8cc5b68bb0e2f4ed', '7e952da799d9cf1748a69c29c4843bcd'),
      ('internal.get_public_frontend_business_affiliations(uuid[])', '34b66eecc9fb656cebebd5b063dd6fed', '3aa0b9409f3e1ffaf637f554c21b51a4'),
      ('internal.get_public_organisation(text)', '9cdf52274a0f3f5cb646b83703cccb4f', 'ecb19d76e488eaccc329229edeb6a252'),
      ('internal.invite_organisation_admin(uuid,text,text,text)', '252e08cc511d321aa03bca47bf010020', 'fbe23eadc1ecd96b08366452f647e1e7'),
      ('internal.my_organisation_links()', '2f99cdd3b7310b1509c6d1ea97d8dfcc', '4b6c766a0663f690dafd6c42d52ae0dc'),
      ('internal.my_sponsorships()', '6e830bc270cb25d788b187837d790ec4', 'aa6cb9af892de64860f37e9557233b7e'),
      ('internal.order_account_erasure(uuid,integer,uuid)', 'b7bf8c96b8fac154f12adc3d2ec5dd5b', '7e71c828fc6ed18c8a1a1939e5af2b7a'),
      ('internal.org_decide_application(uuid,text,text)', '8798ba33a8e6835e34efff59a372bd95', '73c42d0d61570a6ded968de43df32937'),
      ('internal.org_list_affiliations(uuid)', '84278cdc7ad61013c2e9758ea46e61cb', 'ec5237ad58ad207c4cc4de758626aeb2'),
      ('internal.org_update_affiliation(uuid,text,text)', '6f5a5709b237303a84531a2ecc2bd86a', 'c3c627d0fce2e2895822029339a045d7'),
      ('internal.organisation_actor(uuid)', '2cacb0b2e7fd425c48e5fb2cd61c01eb', '16127d32043d75c2c742774006752dc2'),
      ('internal.organisation_listed(private.organisations)', '491b2c97f58d3f90ca1cb41f3a0195b0', '661f82f140d032f917a91f38b7ca7492'),
      ('internal.organisation_sponsorship_rules()', '558e5327d6e8d40d9d21b00cdf86afa5', '5040563bf6d575972627253e366b4615'),
      ('internal.preview_organisation_invite(text)', 'b616b1832e9e7e05c11214659b83be5f', '591c6a204137e45da449169640ffb6d2'),
      ('internal.public_organisation_directory()', '0b210bddeae4258b1a364fc1c2b10cd6', 'e05256838bdffcfced32490a69bd2bab'),
      ('internal.public_post_affiliations(uuid[])', '9c6c7d7e03f590539d06f65954d3fcd5', '9f458ef6d47d3c4b2758417f713f490a'),
      ('internal.public_post_sponsorships(uuid[])', 'bea1f0a382185cb204b8c2348e7dc863', '450f78943ed382cfcb5ac53adf713b3b'),
      ('internal.public_programme_showcases(text)', '3cd8d3aa277ac2bed95c26c1fa17f42b', '2f7532dba5e7539288e6395dff36f977'),
      ('internal.remove_organisation_admin(uuid,uuid,text)', 'bc0ca05a8aa05dfc2ac8725ae1a198ac', '7722d4942afcf2df79e052ef6e432af2'),
      ('internal.search_posts(jsonb)', '3084bc16bb1a0fe19ed94f19a3e23089', 'c58780b42b01f82bc5d86c7bd4a2fe68'),
      ('internal.sponsor_business(uuid,text)', 'e3302ce5da27e4ae15ce9a8208a1dc6e', '34f54a5a3b480e7a6573c0f0ecd9e4e4'),
      ('internal.staff_get_organisation(uuid)', '98da242d11190c87c4c7a79663fad30c', 'e308b4a81308562f92275d0f5df3fc9f'),
      ('internal.start_sponsorship(uuid)', '7ac58b0392e38a3c3ab3ca3dbe718b5d', '592435518b37e921e46b93b1e7531523'),
      ('internal.sweep_sponsorships(integer)', 'b2eeb657aa972b4b541e30c31ab4709d', '17ea17f9b1a5e60c3e6aca63ba0b4abc'),
      ('internal.update_organisation(uuid,integer,jsonb,text)', '241a74ea5b958a100da0c0babd315af5', '8341913d5b4af0fca25e26917eaeb8d4')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'Sponsors and institutions precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 37) then
    raise exception 'Sponsors and institutions precondition: % of 37 functions are in place', applied using errcode='55000';
  end if;
end$$;

-- ------------------------------------------------------------------ tables

-- One link per business (the account), not per post; "member until"; every
-- section. post_id stays as the post the business applied from (none for a
-- link made by invitation) and is cleared, not cascaded, when that post goes.
alter table private.organisation_affiliations add column if not exists account_id uuid;
alter table private.organisation_affiliations add column if not exists member_until date;
update private.organisation_affiliations f set account_id=p.owner_id
  from private.posts p where p.id=f.post_id and f.account_id is null;
-- Two active links of one account to one organisation (one per post before
-- this update) become one: the oldest stays, the others end.
update private.organisation_affiliations f set status='ended',revoked_at=statement_timestamp(),
    revoke_reason='Merged into one link per business'
  where f.status='active' and exists(select 1 from private.organisation_affiliations g
    where g.organisation_id=f.organisation_id and g.account_id=f.account_id and g.status='active'
      and (g.confirmed_at,g.id)<(f.confirmed_at,f.id));
alter table private.organisation_affiliations alter column account_id set not null;
alter table private.organisation_affiliations drop constraint if exists organisation_affiliations_account_id_fkey;
alter table private.organisation_affiliations add constraint organisation_affiliations_account_id_fkey
  foreign key (account_id) references auth.users(id) on delete cascade;
alter table private.organisation_affiliations alter column post_id drop not null;
alter table private.organisation_affiliations alter column post_kind drop not null;
alter table private.organisation_affiliations alter column post_kind drop default;
alter table private.organisation_affiliations drop constraint if exists organisation_affiliations_post_kind_check;
alter table private.organisation_affiliations add constraint organisation_affiliations_post_kind_check
  check (post_kind = any (array['listing'::text, 'business'::text, 'event'::text]));
alter table private.organisation_affiliations drop constraint if exists organisation_affiliations_post_named;
alter table private.organisation_affiliations add constraint organisation_affiliations_post_named
  check ((post_id is null) = (post_kind is null));
alter table private.organisation_affiliations drop constraint if exists organisation_affiliations_post_id_post_kind_fkey;
alter table private.organisation_affiliations add constraint organisation_affiliations_post_id_post_kind_fkey
  foreign key (post_id, post_kind) references private.posts(id, kind) on delete set null;
drop index if exists private.organisation_affiliations_active_idx;
create unique index if not exists organisation_affiliations_account_active_idx
  on private.organisation_affiliations (organisation_id, account_id) where (status = 'active'::text);
create index if not exists organisation_affiliations_account_idx
  on private.organisation_affiliations (account_id);
create index if not exists organisation_affiliations_member_until_idx
  on private.organisation_affiliations (member_until) where (status = 'active'::text and member_until is not null);

-- Requests from any section; one open request per business and organisation.
alter table private.organisation_applications drop constraint if exists organisation_applications_post_kind_check;
alter table private.organisation_applications add constraint organisation_applications_post_kind_check
  check (post_kind = any (array['listing'::text, 'business'::text, 'event'::text]));
update private.organisation_applications a set status='withdrawn',updated_at=statement_timestamp()
  where a.status in('submitted','more_info_required') and exists(select 1 from private.organisation_applications b
    where b.organisation_id=a.organisation_id and b.applicant_id=a.applicant_id
      and b.status in('submitted','more_info_required') and (b.created_at,b.id)<(a.created_at,a.id));
drop index if exists private.organisation_applications_open_idx;
create unique index if not exists organisation_applications_open_applicant_idx
  on private.organisation_applications (organisation_id, applicant_id)
  where (status = any (array['submitted'::text, 'more_info_required'::text]));

-- The business invitation link reuses the administrator invitation's token,
-- expiry and revocation (no second token table); it names no email.
alter table private.organisation_invites add column if not exists purpose text not null default 'admin';
alter table private.organisation_invites drop constraint if exists organisation_invites_purpose_check;
alter table private.organisation_invites add constraint organisation_invites_purpose_check
  check (purpose = any (array['admin'::text, 'business'::text]));
alter table private.organisation_invites alter column email drop not null;
alter table private.organisation_invites drop constraint if exists organisation_invites_email_check;
alter table private.organisation_invites add constraint organisation_invites_email_check
  check (email is null or internal.enquiry_email_valid(email));
alter table private.organisation_invites drop constraint if exists organisation_invites_purpose_email;
alter table private.organisation_invites add constraint organisation_invites_purpose_email
  check ((purpose = 'admin'::text) = (email is not null));

-- The authority check (letter on letterhead and a switchboard call) and the
-- click-to-accept agreement: one current value per organisation; the history
-- is in organisation_events.
alter table private.organisations add column if not exists authority_checked_at timestamptz;
alter table private.organisations add column if not exists authority_checked_by uuid;
alter table private.organisations add column if not exists authority_check_note text;
alter table private.organisations add column if not exists agreement_version text;
alter table private.organisations add column if not exists agreement_accepted_at timestamptz;
alter table private.organisations add column if not exists agreement_accepted_by uuid;
alter table private.organisations drop constraint if exists organisations_authority_check;
alter table private.organisations add constraint organisations_authority_check
  check ((authority_checked_at is null) = (authority_check_note is null)
    and (authority_check_note is null or internal.plain_text_valid(authority_check_note, 5, 500, true)));
alter table private.organisations drop constraint if exists organisations_agreement_check;
alter table private.organisations add constraint organisations_agreement_check
  check ((agreement_accepted_at is null) = (agreement_version is null)
    and (agreement_version is null
      or agreement_version = any (array['sponsor-agreement-v1'::text, 'institution-agreement-v1'::text])));
alter table private.organisations drop constraint if exists organisations_authority_checked_by_fkey;
alter table private.organisations add constraint organisations_authority_checked_by_fkey
  foreign key (authority_checked_by) references auth.users(id) on delete set null;
alter table private.organisations drop constraint if exists organisations_agreement_accepted_by_fkey;
alter table private.organisations add constraint organisations_agreement_accepted_by_fkey
  foreign key (agreement_accepted_by) references auth.users(id) on delete set null;
create index if not exists organisations_authority_checked_by_idx on private.organisations (authority_checked_by)
  where authority_checked_by is not null;
create index if not exists organisations_agreement_accepted_by_idx on private.organisations (agreement_accepted_by)
  where agreement_accepted_by is not null;

-- The organisation emails' outbox kinds (in-app notices stay as well).
alter table private.outbox_events drop constraint if exists outbox_events_kind_check;
alter table private.outbox_events add constraint outbox_events_kind_check check (kind = any (array['payment_completed',
  'payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder',
  'draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received',
  'account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update',
  'post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice',
  'free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder',
  'invoice_issued','package_team_invite','organisation_application_received','organisation_application_decided',
  'organisation_membership_ended','organisation_membership_ending','organisation_registration_decided']));

-- Sponsor invoices: the same numbering, seller block and VAT watch as every
-- invoice; issued to an organisation (no account), with its purchase order,
-- up to R250,000 (bank transfer only), and marked paid by staff.
alter table private.customer_invoices add column if not exists organisation_id uuid;
alter table private.customer_invoices add column if not exists purchase_order text;
alter table private.customer_invoices drop constraint if exists customer_invoices_organisation_id_fkey;
alter table private.customer_invoices add constraint customer_invoices_organisation_id_fkey
  foreign key (organisation_id) references private.organisations(id) on delete restrict;
create index if not exists customer_invoices_organisation_idx on private.customer_invoices (organisation_id, issued_at desc)
  where organisation_id is not null;
alter table private.customer_invoices drop constraint if exists customer_invoices_organisation_buyer;
alter table private.customer_invoices add constraint customer_invoices_organisation_buyer
  check ((organisation_id is null or account_id is null)
    and (organisation_id is null) = (purchase_order is null)
    and (purchase_order is null or internal.plain_text_valid(purchase_order, 2, 60, false)));
alter table private.customer_invoices drop constraint if exists customer_invoices_total_cents_check;
alter table private.customer_invoices add constraint customer_invoices_total_cents_check
  check (total_cents > 0 and (total_cents <= 15000000 or (organisation_id is not null and total_cents <= 25000000)));

-- The price of a sponsored place lives in the catalogue like every price:
-- R150 per place per 30 days, not sold online.
insert into private.plan_versions(plan_code,version,area,label,price_cents,duration_days,slot_capacity,
    activations_per_period,activation_period_days,max_photos,max_videos,is_public)
  values('sponsor_place',1,null,'Sponsored place',15000,30,1,10,30,10,1,false)
  on conflict (plan_code,version) do nothing;

-- A registration's letter sits in its own kind of evidence case, so it never
-- counts as a business check waiting for staff.
alter table private.evidence_cases drop constraint if exists evidence_cases_kind_check;
alter table private.evidence_cases add constraint evidence_cases_kind_check
  check (kind = any (array['kyc'::text, 'business'::text, 'restriction'::text, 'registration'::text]));

-- An institution registers itself (item 88). A registration that is waiting
-- or refused never takes a slug or reaches the directory, which any
-- organisations row could; it becomes an organisation only on approval.
create table if not exists private.organisation_registrations (
  id uuid not null default gen_random_uuid(),
  applicant_id uuid not null,
  name text not null,
  organisation_type text not null,
  website text,
  official_email text not null,
  letter_case_id uuid,
  letter_artifact_id uuid,
  letter_mime text not null,
  letter_digest text not null,
  status text not null default 'submitted',
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  organisation_id uuid,
  created_at timestamptz not null default statement_timestamp(),
  constraint organisation_registrations_pkey primary key (id),
  constraint organisation_registrations_applicant_id_fkey foreign key (applicant_id) references auth.users(id) on delete cascade,
  constraint organisation_registrations_letter_case_id_fkey foreign key (letter_case_id) references private.evidence_cases(id) on delete set null,
  constraint organisation_registrations_letter_artifact_id_fkey foreign key (letter_artifact_id) references private.evidence_artifacts(id) on delete set null,
  constraint organisation_registrations_decided_by_fkey foreign key (decided_by) references auth.users(id) on delete set null,
  constraint organisation_registrations_organisation_id_fkey foreign key (organisation_id) references private.organisations(id) on delete set null,
  constraint organisation_registrations_name_check check (internal.plain_text_valid(name, 2, 160, false)),
  constraint organisation_registrations_type_check check (organisation_type = any (array['chamber_of_commerce'::text,
    'professional_body'::text, 'business_association'::text, 'tourism_association'::text])),
  constraint organisation_registrations_website_check check (website is null or (char_length(website) <= 300
    and website ~ '^https://[a-z0-9-]+([.][a-z0-9-]+)+(/[^ ]*)?$'::text)),
  constraint organisation_registrations_email_check check (internal.enquiry_email_valid(official_email)),
  constraint organisation_registrations_mime_check check (letter_mime = any (array['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text])),
  constraint organisation_registrations_digest_check check (letter_digest ~ '^[a-f0-9]{64}$'::text),
  constraint organisation_registrations_status_check check (status = any (array['submitted'::text, 'approved'::text, 'refused'::text])),
  constraint organisation_registrations_decision_check check ((status = 'submitted') = (decided_at is null)
    and (status <> 'refused' or decision_reason is not null)
    and (decision_reason is null or internal.plain_text_valid(decision_reason, 5, 500, true))
    and (status = 'approved' or organisation_id is null))
);
alter table private.organisation_registrations owner to postgres;
alter table private.organisation_registrations enable row level security;
revoke all on private.organisation_registrations from public, anon, authenticated, service_role;
create unique index if not exists organisation_registrations_open_idx on private.organisation_registrations (applicant_id)
  where status = 'submitted';
create index if not exists organisation_registrations_waiting_idx on private.organisation_registrations (created_at)
  where status = 'submitted';
create index if not exists organisation_registrations_case_idx on private.organisation_registrations (letter_case_id);
create index if not exists organisation_registrations_artifact_idx on private.organisation_registrations (letter_artifact_id)
  where letter_artifact_id is not null;
create index if not exists organisation_registrations_decided_by_idx on private.organisation_registrations (decided_by)
  where decided_by is not null;
create index if not exists organisation_registrations_organisation_idx on private.organisation_registrations (organisation_id)
  where organisation_id is not null;

-- ------------------------------------------------------------ new helpers

-- The fixed tag wording (no free text): "Member of {organisation}" or "Part
-- of the {programme} programme" (a participant without a programme is part
-- of the organisation's own programme). The sponsored tag is always
-- "Supported by {organisation}", built where it is read.
create or replace function internal.affiliation_label(p_type text, p_organisation text, p_programme text)
 returns text
 language sql
 immutable
 set search_path to 'pg_catalog'
as $function$
  select case when p_type='participant'
    then 'Part of the '||coalesce(p_programme,p_organisation)||' programme'
    else 'Member of '||p_organisation end;
$function$;
alter function internal.affiliation_label(text,text,text) owner to postgres;
revoke all on function internal.affiliation_label(text,text,text) from public;

-- The one rule for whether an organisation's tag shows on a post. Badges,
-- the organisation filter in search, the organisation's page, the directory
-- counts and the report all use it:
-- - the post's owner has an active link to the organisation, before its
--   "member until" day, and the organisation is listed;
-- - the post is not an edit copy and holds a place now, and that place is
--   either (a) paid by the member (retail_paid: a single slot or a package,
--   active, paid in full, its term running, renewals included) or (b) this
--   organisation's own active sponsored place.
-- Never on the free 7-day post, free credits, staff grants or house slots,
-- or another organisation's sponsored place. It does not order results.
create or replace function internal.organisation_tag_visible(p_post uuid, p_org uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'pg_catalog'
as $function$
  select exists(
    select 1 from private.posts p
    join private.organisation_affiliations f on f.account_id=p.owner_id and f.organisation_id=p_org
      and f.status='active' and (f.member_until is null or f.member_until>internal.customer_invoice_day(statement_timestamp()))
    join private.organisations o on o.id=f.organisation_id
    join private.post_activations a on a.post_id=p.id and a.released_at is null
    join private.entitlements e on e.id=a.entitlement_id and e.status='active' and e.starts_at<=statement_timestamp()
    where p.id=p_post and p.edit_of is null and internal.organisation_listed(o)
      and ((e.source='retail_paid' and (e.ends_at>statement_timestamp() or internal.slot_chain_end(e.id)>statement_timestamp())
          and exists(select 1 from private.payments pay where pay.id=e.payment_id and pay.owner_id=e.owner_id
            and pay.status='complete'))
        or (e.source='sponsorship' and e.ends_at>statement_timestamp()
          and exists(select 1 from private.organisation_sponsorships s where s.id=e.sponsorship_id
            and s.organisation_id=p_org and s.status='active' and s.starts_at<=statement_timestamp()
            and s.ends_at>statement_timestamp()))));
$function$;
alter function internal.organisation_tag_visible(uuid,uuid) owner to postgres;
revoke all on function internal.organisation_tag_visible(uuid,uuid) from public;

-- Queues one organisation email (the in-app notices stay as they are).
create or replace function internal.queue_organisation_email(p_kind text, p_subject uuid, p_owner uuid, p_key text)
 returns void
 language sql
 set search_path to 'pg_catalog'
as $function$
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
    select p_kind,p_subject,p_owner,p_key
    where p_subject is not null and p_owner is not null
      and exists(select 1 from auth.users u where u.id=p_owner)
  on conflict(dedupe_key) do nothing;
$function$;
alter function internal.queue_organisation_email(text,uuid,uuid,text) owner to postgres;
revoke all on function internal.queue_organisation_email(text,uuid,uuid,text) from public;

-- ------------------------------------------------------ new member commands

-- A business answers an organisation's invitation link: its consent and the
-- organisation's approval in one step. Single use, 14 days, only after the
-- member's own ID review, never for the organisation's own administrators.
create or replace function internal.join_organisation_by_invite(p_token_hash text, p_consent boolean,
  p_member_reference text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.price_draft_actor(); inv private.organisation_invites; o private.organisations;
  aff private.organisation_affiliations; actor_identity text;
begin
  if p_consent is distinct from true then
    raise exception 'consent to share the listed details is required' using errcode='22023',detail='consent_required'; end if;
  if p_member_reference is not null and not internal.plain_text_valid(p_member_reference,1,120,false) then
    raise exception 'member number is invalid' using errcode='22023',detail='application_invalid'; end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into inv from private.organisation_invites where token_hash=p_token_hash;
  if not found or inv.purpose<>'business' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into o from private.organisations where id=inv.organisation_id for update;
  select * into inv from private.organisation_invites where id=inv.id for update;
  actor:=internal.price_draft_actor();
  if inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at<=statement_timestamp() then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  actor_identity:=internal.current_verified_identity(actor);
  if actor_identity is null then
    raise exception 'finish your ID review first' using errcode='PT412',detail='verification_required'; end if;
  if not internal.organisation_listed(o) or o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  -- An administrator cannot approve their own business this way either.
  if exists(select 1 from private.organisation_admins a where a.organisation_id=o.id
      and (a.account_id=actor or internal.current_verified_identity(a.account_id) is not distinct from actor_identity)) then
    raise exception 'another administrator must decide on your own business' using errcode='PT403',detail='self_approval'; end if;
  if exists(select 1 from private.organisation_affiliations f where f.organisation_id=o.id and f.account_id=actor
      and f.status='active') then
    raise exception 'this business is already affiliated' using errcode='PT409',detail='already_affiliated'; end if;
  insert into private.organisation_affiliations(organisation_id,account_id,affiliation_type,confirmed_by)
    values(o.id,actor,case when o.programme_status='affiliation_only' then 'member' else 'participant' end,inv.invited_by)
    returning * into aff;
  update private.organisation_invites set accepted_at=statement_timestamp(),accepted_by=actor where id=inv.id;
  perform internal.record_organisation_event(o.id,actor,'business_invite_accepted',aff.id,
    case when p_member_reference is not null then 'Member number '||p_member_reference end);
  return jsonb_build_object('organisation_slug',o.slug,'affiliation_id',aff.id);
end;
$function$;
alter function internal.join_organisation_by_invite(text,boolean,text) owner to postgres;
revoke all on function internal.join_organisation_by_invite(text,boolean,text) from public;
grant execute on function internal.join_organisation_by_invite(text,boolean,text) to authenticated;

-- The business leaves an organisation: the tag goes at once (a sponsored
-- place runs out to the end of its post's 30 days).
create or replace function internal.leave_organisation(p_affiliation uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.price_draft_actor(); f private.organisation_affiliations;
begin
  select * into f from private.organisation_affiliations where id=p_affiliation and account_id=actor;
  if not found then raise exception 'affiliation not found' using errcode='PT404',detail='affiliation_unavailable'; end if;
  perform 1 from private.organisations o where o.id=f.organisation_id for update;
  select * into f from private.organisation_affiliations where id=f.id for update;
  actor:=internal.price_draft_actor();
  if f.status<>'active' then
    raise exception 'affiliation is not active' using errcode='PT409',detail='affiliation_state'; end if;
  update private.organisation_affiliations set status='ended',revoked_at=statement_timestamp(),revoked_by=actor,
    revoke_reason='The business left' where id=f.id returning * into f;
  perform internal.record_organisation_event(f.organisation_id,actor,'affiliation_left',f.id,null);
  return jsonb_build_object('id',f.id,'status',f.status);
end;
$function$;
alter function internal.leave_organisation(uuid) owner to postgres;
revoke all on function internal.leave_organisation(uuid) from public;
grant execute on function internal.leave_organisation(uuid) to authenticated;

-- Report version 1 for the organisation's administrators: counts only, no
-- personal data. Live tagged posts by section and province, how many linked
-- businesses are ID reviewed and CIPC registered, places used and waiting,
-- and all-time views and enquiries of the live tagged posts.
create or replace function internal.get_organisation_report(p_org uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare o private.organisations; result jsonb;
begin
  perform internal.organisation_actor(p_org);
  select * into o from private.organisations where id=p_org;
  with links as (
    select f.account_id from private.organisation_affiliations f where f.organisation_id=p_org and f.status='active'),
  tagged as (
    select p.id,p.area,p.province_id from links l cross join lateral (select y.* from private.posts y where y.owner_id=l.account_id offset 0) p
    cross join lateral (select 1 from private.public_eligible_posts e0 where e0.id=p.id offset 0) e
    where internal.organisation_tag_visible(p.id,p_org))
  select jsonb_build_object('organisation_name',o.name,'generated_at',statement_timestamp(),
    'live_posts',(select count(*) from tagged),
    'by_section',jsonb_build_object('market',(select count(*) from tagged where area='market'),
      'business',(select count(*) from tagged where area='business'),
      'tourism_events',(select count(*) from tagged where area='tourism_events')),
    'by_province',coalesce((select jsonb_agg(jsonb_build_object('province',x.province_id,'posts',x.n)
      order by x.n desc,x.province_id) from (select province_id,count(*)::integer n from tagged
        group by province_id) x),'[]'::jsonb),
    'businesses',(select count(*) from links),
    'id_reviewed',(select count(*) from links l where internal.current_verified_identity(l.account_id) is not null),
    'cipc_registered',(select count(*) from links l where exists(select 1 from private.frontend_current_cipc_stickers c
      where c.owner_id=l.account_id and c.kind='cipc')),
    'places',jsonb_build_object('capacity',case when o.programme_status in('founding_trial','active_paid')
        then o.sponsored_capacity else 0 end,
      'used',(select count(*) from private.organisation_sponsorships s where s.organisation_id=p_org and s.status='active'),
      'waiting',(select count(*) from private.organisation_sponsorships s where s.organisation_id=p_org
        and s.status='waitlisted')),
    'views',(select coalesce(sum(v.views),0) from private.post_view_days v where v.post_id in(select id from tagged)),
    'enquiries',(select count(*) from private.enquiries q where q.post_id in(select id from tagged)))
  into result;
  perform internal.organisation_actor(p_org);
  return result;
end;
$function$;
alter function internal.get_organisation_report(uuid) owner to postgres;
revoke all on function internal.get_organisation_report(uuid) from public;
grant execute on function internal.get_organisation_report(uuid) to authenticated;

-- ----------------------------------------------------------- sponsor invoices

-- Staff issue a sponsor's invoice: places (10, 25, 50, 100 or 250) for 90 or
-- 180 days at R150 per place per 30 days, against the organisation's
-- purchase order; the same invoice numbers, seller block and VAT watch as
-- every invoice. Paid by bank transfer only (Ozow accepts R1,300 at most).
create or replace function internal.issue_organisation_invoice(p_org uuid, p_places integer, p_term_days integer,
  p_purchase_order text, p_reason text, p_request_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid; o private.organisations; plan private.plan_versions; prior private.customer_invoices;
  made private.customer_invoices; issued timestamptz; issued_on date; year_number integer; next_number integer;
  unit bigint; po text:=btrim(coalesce(p_purchase_order,''));
begin
  actor := internal.staff_actor('payments:refund');
  if p_places is null or p_places not in (10, 25, 50, 100, 250) or p_term_days is null or p_term_days not in (90, 180)
      or p_request_id is null or not internal.plain_text_valid(po, 2, 60, false) then
    raise exception 'places, term and purchase order required' using errcode='22023', detail='invoice_issue_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 500, true), false) then
    raise exception 'audit reason required' using errcode='22023';
  end if;
  select * into o from private.organisations where id=p_org for update;
  if not found then raise exception 'organisation not found' using errcode='PT404', detail='organisation_unavailable'; end if;
  actor := internal.staff_actor('payments:refund');
  select * into prior from private.customer_invoices i where i.issued_by = actor and i.request_id = p_request_id;
  if found then
    if prior.organisation_id = o.id and prior.slots = p_places and prior.purchase_order = po then
      return internal.customer_invoice_dto(prior, actor) || jsonb_build_object('repeated', true);
    end if;
    raise exception 'that request already issued another invoice' using errcode='PT409', detail='invoice_request_conflict';
  end if;
  if o.programme_status in ('suspended', 'ended') then
    raise exception 'this programme is not active' using errcode='PT409', detail='organisation_inactive'; end if;
  select * into plan from private.plan_versions v where v.plan_code = 'sponsor_place' and v.retired_at is null
    order by v.version desc limit 1;
  if not found then raise exception 'no sponsor place price' using errcode='PT409', detail='invoice_plan_unavailable'; end if;
  if not exists(select 1 from private.invoice_merchant_config c where c.singleton
      and c.registration_status = 'not_registered' and c.confirmed_at is not null) then
    raise exception 'the VAT registration setting changed; invoices need updating first'
      using errcode='PT409', detail='invoice_vat_status_changed';
  end if;
  unit := plan.price_cents * p_term_days / plan.duration_days;
  issued := clock_timestamp();
  issued_on := internal.customer_invoice_day(issued);
  year_number := extract(year from issued_on)::integer;
  insert into private.customer_invoice_numbers as n (invoice_year, last_number) values (year_number, 1)
    on conflict (invoice_year) do update set last_number = n.last_number + 1
    returning n.last_number into next_number;
  insert into private.customer_invoices (invoice_number, invoice_year, sequence_number, account_id, organisation_id,
      purchase_order, plan_version_id, slots, unit_price_cents, total_cents, description, due_on, issued_by, issue_reason,
      request_id, seller, issued_at)
    values ('VM-' || year_number::text || '-' || lpad(next_number::text, 6, '0'), year_number, next_number, null, o.id,
      po, plan.id, p_places, unit, unit * p_places,
      p_places::text || ' sponsored places for ' || p_term_days::text || ' days',
      issued_on + 30, actor, btrim(p_reason), p_request_id,
      jsonb_build_object('legal_name', 'Verifymzansi (Pty) Ltd', 'registration_number', '2026/155305/07',
        'vat_registered', false), issued)
    returning * into made;
  perform internal.record_organisation_event(o.id, actor, 'invoice_issued', made.id, btrim(p_reason));
  perform internal.staff_actor('payments:refund');
  return internal.customer_invoice_dto(made, actor) || jsonb_build_object('repeated', false);
end;
$function$;
alter function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) owner to postgres;
revoke all on function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) from public;
grant execute on function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) to authenticated;

-- A second staff member marks a sponsor's invoice paid when the bank
-- transfer has cleared (as Xero's "mark as paid": the bank reference, the
-- date and who marked it are kept with the payment). The places and the end
-- date switch on then; nothing renews automatically.
create or replace function internal.mark_organisation_invoice_paid(p_invoice uuid, p_bank_reference text,
  p_cleared_on text, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid; inv private.customer_invoices; o private.organisations; reference text; cleared date;
  pay uuid; plan private.plan_versions; term integer; starts timestamptz; running boolean;
begin
  actor := internal.staff_actor('payments:confirm_transfer');
  reference := regexp_replace(btrim(coalesce(p_bank_reference, '')), '\s+', ' ', 'g');
  if reference !~ '^[A-Za-z0-9][A-Za-z0-9 ._:/-]{3,59}$'
      or length(regexp_replace(reference, '[^A-Za-z0-9]', '', 'g')) < 4 then
    raise exception 'bank reference must be 4 to 60 letters, digits, spaces or . _ : / -'
      using errcode='22023', detail='bank_reference_invalid';
  end if;
  if p_cleared_on is null or p_cleared_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'date the money cleared required' using errcode='22023', detail='cleared_date_invalid'; end if;
  begin
    cleared := p_cleared_on::date;
  exception when others then
    raise exception 'date the money cleared required' using errcode='22023', detail='cleared_date_invalid';
  end;
  if cleared > internal.customer_invoice_day(statement_timestamp())
      or cleared < internal.customer_invoice_day(statement_timestamp()) - 90 then
    raise exception 'the money must have cleared today or in the last 90 days' using errcode='22023', detail='cleared_date_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 500, true), false) then
    raise exception 'audit reason required' using errcode='22023';
  end if;
  select * into inv from private.customer_invoices where id=p_invoice and organisation_id is not null;
  if not found then raise exception 'invoice not found' using errcode='PT404', detail='invoice_unavailable'; end if;
  select * into o from private.organisations where id=inv.organisation_id for update;
  select * into inv from private.customer_invoices where id=inv.id for update;
  actor := internal.staff_actor('payments:confirm_transfer');
  if inv.status <> 'issued' then
    raise exception 'this invoice is not waiting for payment' using errcode='PT409', detail='invoice_not_issued'; end if;
  -- Four eyes, as for an account's payment: the staff member marking it paid
  -- has their own accepted ID review and is not the one who issued it.
  perform internal.assert_staff_payment_actor(actor, inv.issued_by);
  if o.programme_status in ('suspended', 'ended') then
    raise exception 'this programme is not active; return the money' using errcode='PT409', detail='organisation_inactive';
  end if;
  select * into plan from private.plan_versions where id=inv.plan_version_id;
  -- The invoice's places run on their own dates: from now for its term.
  term := inv.unit_price_cents::integer * plan.duration_days / plan.price_cents::integer;
  insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,
      fulfillment_status,provider,completed_at)
    values(null,'plan',plan.id,inv.total_cents,'ZAR',jsonb_build_object('customer_invoice_id',inv.id,
        'organisation_id',o.id,'purchase_order',inv.purchase_order,'bank_reference',reference,
        'cleared_on',cleared,'marked_by',actor,'reason',btrim(p_reason),
        'places_until',statement_timestamp()+make_interval(days=>term)),
      'complete','fulfilled','invoice',statement_timestamp())
    returning id into pay;
  update private.customer_invoices set status='paid', payment_id=pay, paid_at=statement_timestamp() where id=inv.id;
  -- Add on (owner, 3 Dec 2026): while a paid programme runs, these places
  -- are added to the running ones and the programme lasts to the later end;
  -- nothing is replaced. The sweep takes each invoice's places off on its
  -- own end date.
  running := o.programme_status='active_paid' and o.programme_ends_at>statement_timestamp();
  starts := case when running then o.programme_starts_at else statement_timestamp() end;
  update private.organisations set programme_status='active_paid',
      sponsored_capacity=case when running then o.sponsored_capacity else 0 end+inv.slots,
      programme_starts_at=starts,
      programme_ends_at=greatest(case when running then o.programme_ends_at end,
        statement_timestamp()+make_interval(days=>term)),
      revision=revision+1, updated_at=statement_timestamp()
    where id=o.id;
  perform internal.record_organisation_event(o.id, actor, 'invoice_paid', inv.id, btrim(p_reason));
  perform internal.staff_actor('payments:confirm_transfer');
  select * into inv from private.customer_invoices where id=inv.id;
  return internal.customer_invoice_dto(inv, actor);
end;
$function$;
alter function internal.mark_organisation_invoice_paid(uuid,text,text,text) owner to postgres;
revoke all on function internal.mark_organisation_invoice_paid(uuid,text,text,text) from public;
grant execute on function internal.mark_organisation_invoice_paid(uuid,text,text,text) to authenticated;

-- ----------------------------------------------- institution self-registration

-- An ID-reviewed member registers an institution (chamber, professional
-- body, business or tourism association) with one letter on letterhead. The
-- website stores the letter as private evidence (encrypted, as a CIPC
-- document) with the artifact this returns; a retried request with the same
-- letter answers the same registration.
create or replace function internal.register_institution(p_name text, p_type text, p_website text,
  p_official_email text, p_letter_digest text, p_letter_mime text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.price_draft_actor(); r private.organisation_registrations; case_id uuid;
  art private.evidence_artifacts;
begin
  if p_letter_digest is null or p_letter_digest !~ '^[a-f0-9]{64}$' or p_letter_mime is null
      or p_letter_mime not in('application/pdf','image/jpeg','image/png') then
    raise exception 'a letter on letterhead is required' using errcode='22023', detail='registration_invalid'; end if;
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  if internal.current_verified_identity(actor) is null then
    raise exception 'finish your ID review first' using errcode='PT412', detail='verification_required'; end if;
  select * into r from private.organisation_registrations x where x.applicant_id=actor and x.status='submitted';
  if found then
    if r.letter_digest=p_letter_digest and r.name=p_name then
      return jsonb_build_object('registration_id',r.id,'case_id',r.letter_case_id,'artifact_id',r.letter_artifact_id,
        'owner_id',actor,'completed',exists(select 1 from private.evidence_artifacts a where a.id=r.letter_artifact_id
          and a.state<>'intent'));
    end if;
    raise exception 'a registration is already waiting for review' using errcode='PT409', detail='registration_open';
  end if;
  if (select count(*) from private.organisation_registrations x where x.applicant_id=actor
      and x.created_at>statement_timestamp()-interval '30 days')>=3 then
    raise exception 'too many registrations this month' using errcode='PT429', detail='registration_limit'; end if;
  insert into private.evidence_cases(subject_id,kind) values(actor,'registration') returning id into case_id;
  insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
    values(case_id,actor,'registration','evidence/'||case_id||'/'||gen_random_uuid()) returning * into art;
  begin
    insert into private.organisation_registrations(applicant_id,name,organisation_type,website,official_email,
        letter_case_id,letter_artifact_id,letter_mime,letter_digest)
      values(actor,btrim(p_name),p_type,nullif(btrim(coalesce(p_website,'')),''),lower(btrim(coalesce(p_official_email,''))),
        case_id,art.id,p_letter_mime,p_letter_digest)
      returning * into r;
  exception when check_violation or not_null_violation then
    raise exception 'registration details are invalid' using errcode='22023', detail='registration_invalid';
  end;
  return jsonb_build_object('registration_id',r.id,'case_id',case_id,'artifact_id',art.id,'owner_id',actor,
    'completed',false);
end;
$function$;
alter function internal.register_institution(text,text,text,text,text,text) owner to postgres;
revoke all on function internal.register_institution(text,text,text,text,text,text) from public;
grant execute on function internal.register_institution(text,text,text,text,text,text) to authenticated;

-- Staff's "Registrations waiting" list (and those decided in the last 90
-- days): name, type, website, official email, the applicant's short name,
-- the date, and whether the letter is ready to open.
create or replace function internal.get_staff_organisation_registrations()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
begin
  perform internal.staff_actor('organisation:manage');
  return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'organisation_type',r.organisation_type,
      'website',r.website,'official_email',r.official_email,
      'applicant_name',internal.profile_public_name((select f.display_name from private.profiles f where f.account_id=r.applicant_id)),
      'created_at',r.created_at,'status',r.status,'decided_at',r.decided_at,'decision_reason',r.decision_reason,
      'letter_ready',exists(select 1 from private.evidence_artifacts a where a.id=r.letter_artifact_id and a.state='clean'),
      'organisation_id',r.organisation_id) order by r.status<>'submitted',r.created_at desc,r.id),'[]'::jsonb)
    from (select * from private.organisation_registrations x
      where x.status='submitted' or x.decided_at>statement_timestamp()-interval '90 days'
      order by x.status<>'submitted',x.created_at desc,x.id limit 200) r);
end;
$function$;
alter function internal.get_staff_organisation_registrations() owner to postgres;
revoke all on function internal.get_staff_organisation_registrations() from public;
grant execute on function internal.get_staff_organisation_registrations() to authenticated;

-- Staff phone the institution's switchboard, then approve or refuse (a
-- refusal needs a reason, which the applicant is emailed). Approval creates
-- the institution as "membership only" with the applicant as its owner
-- administrator; it is listed once that administrator accepts its agreement.
create or replace function internal.decide_organisation_registration(p_registration uuid, p_decision text, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); r private.organisation_registrations; made jsonb;
  base text; candidate text; n integer:=1; org uuid;
begin
  perform internal.organisation_reason(p_reason);
  if p_decision is null or p_decision not in('approve','refuse') then
    raise exception 'unknown decision' using errcode='22023', detail='registration_invalid'; end if;
  select * into r from private.organisation_registrations where id=p_registration for update;
  if not found then raise exception 'registration not found' using errcode='PT404', detail='registration_unavailable'; end if;
  actor:=internal.staff_actor('organisation:manage');
  if r.status<>'submitted' then
    raise exception 'registration already decided' using errcode='PT409', detail='registration_state'; end if;
  if internal.same_identity(actor, r.applicant_id) then
    raise exception 'another staff member must decide your own registration' using errcode='42501',
      detail='self_approval'; end if;
  if p_decision='approve' then
    base:=left(btrim(regexp_replace(regexp_replace(lower(r.name),'[^a-z0-9]+','-','g'),'(^-+|-+$)','','g')),50);
    if length(base)<3 then base:='institution'; end if;
    candidate:=base;
    while exists(select 1 from private.organisations o where o.slug=candidate) loop
      n:=n+1; candidate:=base||'-'||n;
    end loop;
    made:=internal.create_organisation(candidate,r.name,r.organisation_type,p_reason);
    org:=(made->>'id')::uuid;
    update private.organisations set programme_status='affiliation_only',is_public=true,website=r.website,
        public_email=r.official_email,revision=revision+1,updated_at=statement_timestamp()
      where id=org;
    insert into private.organisation_admins(organisation_id,account_id,role,added_by) values(org,r.applicant_id,'owner',actor);
    update private.organisation_registrations set status='approved',decided_by=actor,decided_at=statement_timestamp(),
      organisation_id=org where id=r.id;
    perform internal.record_organisation_event(org,actor,'registration_approved',r.id,p_reason);
  else
    update private.organisation_registrations set status='refused',decided_by=actor,decided_at=statement_timestamp(),
      decision_reason=btrim(p_reason) where id=r.id;
  end if;
  -- The letter is kept 30 days after the decision, as other evidence.
  update private.evidence_cases set status='decided' where id=r.letter_case_id and status='open';
  perform internal.queue_organisation_email('organisation_registration_decided',r.id,r.applicant_id,
    'organisation_registration_decided:'||r.id);
  return jsonb_build_object('id',r.id,'status',case p_decision when 'approve' then 'approved' else 'refused' end,
    'organisation_id',org);
end;
$function$;
alter function internal.decide_organisation_registration(uuid,text,text) owner to postgres;
revoke all on function internal.decide_organisation_registration(uuid,text,text) from public;
grant execute on function internal.decide_organisation_registration(uuid,text,text) to authenticated;

-- Opening a registration's letter: staff (organisation:manage) are told
-- which file, and the opening is logged as every evidence opening is; the
-- website then reads it with the service role.
create or replace function internal.authorize_registration_letter(p_registration uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); r private.organisation_registrations;
  c private.evidence_cases;
begin
  select * into r from private.organisation_registrations where id=p_registration;
  if found then select * into c from private.evidence_cases where id=r.letter_case_id; end if;
  if r.id is null or c.id is null or r.letter_artifact_id is null or not exists(select 1 from private.evidence_artifacts a
      where a.id=r.letter_artifact_id and a.state='clean' and (a.retain_until is null or a.retain_until>statement_timestamp())) then
    raise exception 'this letter is no longer available' using errcode='PT404', detail='registration_unavailable'; end if;
  -- A registration case is never claimed, so its one review is generation 1.
  insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
    values(actor,c.id,'routine_review',c.version,greatest(c.claim_generation,1),array[r.letter_artifact_id]);
  return jsonb_build_object('registration_id',r.id,'case_id',r.letter_case_id,'artifact_id',r.letter_artifact_id,
    'mime',r.letter_mime);
end;
$function$;
alter function internal.authorize_registration_letter(uuid) owner to postgres;
revoke all on function internal.authorize_registration_letter(uuid) from public;
grant execute on function internal.authorize_registration_letter(uuid) to authenticated;

create or replace function internal.registration_letter_object(p_registration uuid)
 returns jsonb
 language sql
 stable
 security definer
 set search_path to 'pg_catalog'
as $function$
  select jsonb_build_object('object_key',a.object_key,'sha256',a.sha256,'content_sha256',a.content_sha256,
    'size_bytes',a.size_bytes,'mime',r.letter_mime)
  from private.organisation_registrations r join private.evidence_artifacts a on a.id=r.letter_artifact_id
    and a.case_id=r.letter_case_id
  where r.id=p_registration and a.purpose='registration' and a.state='clean' and a.content_sha256=r.letter_digest
    and (a.retain_until is null or a.retain_until>statement_timestamp());
$function$;
alter function internal.registration_letter_object(uuid) owner to postgres;
revoke all on function internal.registration_letter_object(uuid) from public;
grant execute on function internal.registration_letter_object(uuid) to service_role;

-- ------------------------------------------------ replaced functions

CREATE OR REPLACE FUNCTION internal.accept_organisation_invite(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); inv private.organisation_invites; o private.organisations; n integer; r text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into inv from private.organisation_invites where token_hash=p_token_hash;
  -- A business invitation is answered with api.join_organisation_by_invite.
  if not found or inv.purpose<>'admin' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into o from private.organisations where id=inv.organisation_id for update;
  select * into inv from private.organisation_invites where id=inv.id for update;
  actor:=internal.price_draft_actor();
  if inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at<=statement_timestamp() then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  if not exists(select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null and lower(u.email)=inv.email) then
    raise exception 'sign in with the invited email address' using errcode='42501',detail='invite_email_mismatch'; end if;
  if internal.current_verified_identity(actor) is null then
    raise exception 'complete identity verification first' using errcode='42501',detail='verification_required'; end if;
  if o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  if not exists(select 1 from private.organisation_admins where organisation_id=o.id and account_id=actor) then
    select count(*) into n from private.organisation_admins where organisation_id=o.id;
    if n>=o.admin_limit then raise exception 'administrator limit reached' using errcode='PT409',detail='admin_limit'; end if;
    r:=case when n=0 then 'owner' else 'admin' end;
    insert into private.organisation_admins(organisation_id,account_id,role,added_by) values(o.id,actor,r,inv.invited_by);
  end if;
  update private.organisation_invites set accepted_at=statement_timestamp(),accepted_by=actor where id=inv.id;
  perform internal.record_organisation_event(o.id,actor,'admin_invite_accepted',inv.id,null);
  return jsonb_build_object('organisation_slug',o.slug,
    'role',(select a.role from private.organisation_admins a where a.organisation_id=o.id and a.account_id=actor));
end;
$function$;
alter function internal.accept_organisation_invite(text) owner to postgres;
revoke all on function internal.accept_organisation_invite(text) from public;
grant execute on function internal.accept_organisation_invite(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.affiliation_sponsorship_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s record; freed boolean:=false;
begin
  perform 1 from private.organisations o where o.id=new.organisation_id for update;
  for s in select id from private.organisation_sponsorships where affiliation_id=new.id
      and status in('active','waitlisted') loop
    -- The business was removed or left: the place runs out (notice period).
    freed:=internal.finish_sponsorship(s.id,'ended','Affiliation ended',new.revoked_by) or freed;
  end loop;
  if freed then perform internal.fill_sponsorship_places(new.organisation_id); end if;
  return null;
end;
$function$;
alter function internal.affiliation_sponsorship_rules() owner to postgres;
revoke all on function internal.affiliation_sponsorship_rules() from public;

CREATE OR REPLACE FUNCTION internal.apply_to_organisation(p_org uuid, p_programme uuid, p_post_id uuid, p_reason text, p_member_reference text, p_share_representative_name boolean, p_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); o private.organisations; post private.posts;
  app private.organisation_applications;
begin
  if p_consent is distinct from true or p_share_representative_name is null then
    raise exception 'consent to share the listed details is required' using errcode='22023',detail='consent_required'; end if;
  -- The business applies once, from any of its own posts in any section (the
  -- post it applies from); the link that follows is to the account.
  select * into post from private.posts where id=p_post_id and owner_id=actor and kind in('listing','business','event')
    and edit_of is null and status not in('archived') for share;
  if not found then
    raise exception 'choose one of your posts' using errcode='PT404',detail='business_unavailable'; end if;
  -- An organisation sees only people whose ID we have reviewed.
  if internal.current_verified_identity(actor) is null then
    raise exception 'finish your ID review first' using errcode='PT412',detail='verification_required'; end if;
  select * into o from private.organisations where id=p_org for share;
  if not found or not internal.organisation_listed(o) or not o.accepting_applications then
    raise exception 'this organisation is not accepting requests' using errcode='PT409',detail='applications_closed'; end if;
  actor:=internal.price_draft_actor();
  if p_programme is not null and not exists(select 1 from private.organisation_programmes pr
      where pr.id=p_programme and pr.organisation_id=o.id and pr.active) then
    raise exception 'programme not found' using errcode='PT404',detail='programme_unavailable'; end if;
  if exists(select 1 from private.organisation_affiliations f where f.organisation_id=o.id and f.account_id=actor
      and f.status='active') then
    raise exception 'this business is already affiliated' using errcode='PT409',detail='already_affiliated'; end if;
  if (select count(*) from private.organisation_applications a where a.applicant_id=actor
      and a.created_at>statement_timestamp()-interval '1 day')>=10 then
    raise exception 'too many requests today' using errcode='PT429',detail='application_limit'; end if;
  begin
    insert into private.organisation_applications(organisation_id,programme_id,post_id,post_kind,applicant_id,reason,
      member_reference,share_representative_name,consented_at)
    values(o.id,p_programme,post.id,post.kind,actor,p_reason,p_member_reference,p_share_representative_name,
      statement_timestamp())
    returning * into app;
  exception when unique_violation then
    raise exception 'a request for this organisation is already open' using errcode='PT409',detail='application_open';
  when check_violation then
    raise exception 'request details are invalid' using errcode='22023',detail='application_invalid';
  end;
  perform internal.notify_account(a.account_id,'organisation_application_received',app.id,post.id,o.id)
    from private.organisation_admins a where a.organisation_id=o.id;
  perform internal.queue_organisation_email('organisation_application_received',app.id,a.account_id,
      'organisation_application_received:'||app.id||':'||a.account_id)
    from private.organisation_admins a where a.organisation_id=o.id;
  return jsonb_build_object('id',app.id,'status',app.status);
end;
$function$;
alter function internal.apply_to_organisation(uuid,uuid,uuid,text,text,boolean,boolean) owner to postgres;
revoke all on function internal.apply_to_organisation(uuid,uuid,uuid,text,text,boolean,boolean) from public;
grant execute on function internal.apply_to_organisation(uuid,uuid,uuid,text,text,boolean,boolean) to authenticated;

CREATE OR REPLACE FUNCTION internal.claim_supported_notification_outbox(p_supported_kinds text[], p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  -- Each kind once; 34 kinds since the organisation emails (checklist items 36, 46 and 88).
  if p_supported_kinds is null or cardinality(p_supported_kinds) not between 1 and 34 or coalesce(array_ndims(p_supported_kinds),0)<>1
    or (select count(distinct coalesce(k,'')) from unnest(p_supported_kinds) k)<>cardinality(p_supported_kinds) then raise exception 'supported mail kinds required' using errcode='22023';end if;
  if exists(select 1 from unnest(p_supported_kinds) k where k is null or k not in('payment_completed','payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder','draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received','account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice','free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite','organisation_application_received','organisation_application_decided','organisation_membership_ended','organisation_membership_ending','organisation_registration_decided')) then raise exception 'unsupported mail kind' using errcode='22023';end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid limit' using errcode='22023'; end if;
  with due as (select id from private.outbox_events where kind=any(p_supported_kinds) and processed_at is null
    and delivery_attempts<8 and delivery_after<=statement_timestamp()
    and (delivery_until is null or delivery_until<statement_timestamp())
    order by created_at,id for update skip locked limit p_limit), claimed as (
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
alter function internal.claim_supported_notification_outbox(text[],integer) owner to postgres;
revoke all on function internal.claim_supported_notification_outbox(text[],integer) from public;
grant execute on function internal.claim_supported_notification_outbox(text[],integer) to service_role;

CREATE OR REPLACE FUNCTION internal.close_my_account()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.account_closing_actor(); er private.account_erasures; rule private.privacy_request_rules;
  r private.privacy_requests; address text; now_at timestamptz;
begin
  perform internal.lock_evidence_subject(actor);
  actor := internal.account_closing_actor(); -- the session is still live after the wait
  select u.email into address from auth.users u where u.id = actor;
  if address is null or length(address) not between 3 and 254 then
    raise exception 'live confirmed member session required' using errcode = '42501';
  end if;
  -- The only owner of an organisation that has not ended hands it on first
  -- (as GitHub asks of an organisation's last owner).
  if exists(select 1 from private.organisation_admins a join private.organisations o on o.id = a.organisation_id
      where a.account_id = actor and a.role = 'owner' and o.programme_status <> 'ended'
        and not exists(select 1 from private.organisation_admins b where b.organisation_id = a.organisation_id
          and b.account_id <> actor and b.role = 'owner')) then
    raise exception 'you are the only owner of an organisation; make another administrator its owner first'
      using errcode = 'PT409', detail = 'sole_organisation_owner';
  end if;
  er := internal.close_account_now(actor, 'member', actor);
  select * into rule from private.privacy_request_rules where request_type = 'deletion';
  now_at := clock_timestamp();
  insert into private.privacy_requests (type, subject_user_id, requester_email, description, identity_check,
    received_at, due_by, legal_basis)
  values ('deletion', actor, address,
    'Closed the account from the account page after signing in again. Erase it after the 30-day grace period.',
    'session', now_at, er.erase_after + interval '7 days', rule.source)
  returning * into r;
  insert into private.privacy_request_events (request_id, actor_id, action, represented_revision)
    values (r.id, actor, 'submitted', 1);
  insert into private.privacy_notice_jobs (request_id, kind) values (r.id, 'submitted');
  insert into private.account_erasure_requests (request_id, user_id, linked_how) values (r.id, actor, 'member_closed');
  return jsonb_build_object('status', 'closed', 'closed_at', er.closed_at, 'erase_after', er.erase_after,
    'request_id', r.id);
end;
$function$;
alter function internal.close_my_account() owner to postgres;
revoke all on function internal.close_my_account() from public;
grant execute on function internal.close_my_account() to authenticated;

CREATE OR REPLACE FUNCTION internal.customer_invoice_dto(i private.customer_invoices, p_staff uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('invoice_id', i.id, 'invoice_number', i.invoice_number, 'status', i.status,
    'issued_at', i.issued_at, 'due_on', to_char(i.due_on::timestamp, 'YYYY-MM-DD'),
    'seller', i.seller,
    'buyer', case when i.buyer_name is null then null else jsonb_build_object('name', i.buyer_name,
      'address', i.buyer_address, 'registration_number', i.buyer_registration_number) end,
    'revision', i.revision, 'term_days', (select v.duration_days from private.plan_versions v where v.id = i.plan_version_id),
    'slots', i.slots, 'unit_price_cents', i.unit_price_cents, 'total_cents', i.total_cents,
    'description', i.description, 'currency', 'ZAR', 'payment_reference', i.invoice_number,
    'cooling_off_consent_at', i.cooling_off_consent_at, 'cooling_off_consent_version', i.cooling_off_consent_version,
    'consent', internal.customer_invoice_consent(),
    'paid_at', i.paid_at, 'payment_id', i.payment_id,
    'payment_status', (select p.status from private.payments p where p.id = i.payment_id),
    'voided_at', i.voided_at,
    'transfer_waiting', exists(select 1 from private.invoice_transfers t
      where t.customer_invoice_id = i.id and internal.invoice_transfer_waiting(t)),
    'latest_attempt', (select jsonb_build_object('payment_id', p.id, 'attempt', l.attempt, 'status', p.status,
        'checkout_open', p.status = 'pending' and p.checkout_url is not null
          and p.checkout_expires_at > pg_catalog.clock_timestamp())
      from private.customer_invoice_payments l join private.payments p on p.id = l.payment_id
      where l.invoice_id = i.id order by l.attempt desc limit 1))
  -- 20261120045404: an added-slots invoice says the whole days it was
  -- issued for (`term_days` stays the package's term) and its package's end,
  -- with which the added slots end.
  || coalesce((select jsonb_build_object('days_added', r.invoiced_days,
      'package_ends_at', (select max(e.ends_at) from private.entitlements e
        where e.package_id = r.package_id and e.status = 'active'))
    from private.package_invoice_requests r where r.invoice_id = i.id and r.kind = 'add'), '{}'::jsonb)
  -- A sponsor's invoice (20261203200027_sponsors_and_institutions.sql): the
  -- organisation, its purchase order and who marked it paid.
  || case when i.organisation_id is null then '{}'::jsonb else jsonb_build_object(
    'organisation_id', i.organisation_id,
    'organisation_name', (select o.name from private.organisations o where o.id = i.organisation_id),
    'purchase_order', i.purchase_order,
    'marked_paid_by', (select internal.profile_public_name(f.display_name) from private.payments p
      join private.profiles f on f.account_id = (p.snapshot->>'marked_by')::uuid where p.id = i.payment_id)) end
  || case when p_staff is null then '{}'::jsonb else jsonb_build_object('account_id', i.account_id,
    'customer_email', (select u.email from auth.users u where u.id = i.account_id),
    'customer_name', internal.profile_public_name((select f.display_name from private.profiles f where f.account_id = i.account_id)),
    'issued_by_me', internal.same_identity(i.issued_by, p_staff),
    'issued_by_name', internal.profile_public_name((select f.display_name from private.profiles f where f.account_id = i.issued_by)),
    'issue_reason', i.issue_reason, 'void_reason', i.void_reason,
    'attempts', (select count(*) from private.customer_invoice_payments l where l.invoice_id = i.id),
    'extra_payments', coalesce((select jsonb_agg(p.id order by p.completed_at, p.id)
      from private.customer_invoice_payments l join private.payments p on p.id = l.payment_id
      where l.invoice_id = i.id and p.completed_at is not null and p.id is distinct from i.payment_id), '[]'::jsonb)) end;
$function$;
alter function internal.customer_invoice_dto(private.customer_invoices,uuid) owner to postgres;
revoke all on function internal.customer_invoice_dto(private.customer_invoices,uuid) from public;

CREATE OR REPLACE FUNCTION internal.customer_invoice_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; counter integer; issued_on date;
begin
  -- An erasure unlinks the erased account from this kept record (20261116175757_close_and_erase_account.sql);
  -- nothing else may change with it.
  if tg_op = 'UPDATE' and coalesce(pg_catalog.current_setting('vm.erasure', true), '') <> '' then
    if internal.erasure_unlinks(to_jsonb(old), to_jsonb(new), array['account_id']) then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('vm.retention', true) = 'on' then return old; end if;
    raise exception 'invoices are never removed; void it instead' using errcode='23514';
  end if;
  if tg_op = 'INSERT' then
    select n.last_number into counter from private.customer_invoice_numbers n
      where n.invoice_year = new.invoice_year for update;
    issued_on := internal.customer_invoice_day(new.issued_at);
    if counter is distinct from new.sequence_number
        or new.invoice_year <> extract(year from issued_on)::integer
        or new.due_on not between issued_on + 1 and issued_on + 30
        or new.status <> 'issued' or new.payment_id is not null or new.paid_at is not null
        or new.voided_by is not null or new.voided_at is not null or new.void_reason is not null
        or new.buyer_name is not null or new.cooling_off_consent_at is not null or new.revision <> 1 then
      raise exception 'an invoice is issued unpaid, with the next number of its year' using errcode='23514';
    end if;
    return new;
  end if;
  if (new.id, new.invoice_number, new.invoice_year, new.sequence_number, new.account_id, new.plan_version_id,
      new.slots, new.unit_price_cents, new.total_cents, new.description, new.issued_at, new.due_on, new.issued_by,
      new.issue_reason, new.request_id, new.seller, new.organisation_id, new.purchase_order)
    is distinct from (old.id, old.invoice_number, old.invoice_year, old.sequence_number, old.account_id,
      old.plan_version_id, old.slots, old.unit_price_cents, old.total_cents, old.description, old.issued_at,
      old.due_on, old.issued_by, old.issue_reason, old.request_id, old.seller, old.organisation_id, old.purchase_order)
    or old.status <> 'issued'
    or (old.cooling_off_consent_at is not null
      and (new.cooling_off_consent_at, new.cooling_off_consent_version)
        is distinct from (old.cooling_off_consent_at, old.cooling_off_consent_version)) then
    raise exception 'an issued invoice keeps its facts; a paid or void invoice never changes' using errcode='23514';
  end if;
  if (new.buyer_name, new.buyer_address, new.buyer_registration_number, new.buyer_saved_at)
      is distinct from (old.buyer_name, old.buyer_address, old.buyer_registration_number, old.buyer_saved_at) then
    if new.status <> 'issued' or new.revision <> old.revision + 1 or new.buyer_name is null then
      raise exception 'billing details change only on an issued invoice, as a new revision' using errcode='23514';
    end if;
  elsif new.revision <> old.revision then
    raise exception 'an invoice revision changes only with its billing details' using errcode='23514';
  end if;
  if new.status = 'paid' then
    select * into pay from private.payments p where p.id = new.payment_id;
    -- A sponsor's invoice (20261203200027_sponsors_and_institutions.sql) is
    -- paid by bank transfer only, marked paid by staff: an invoice payment
    -- with no account, of the invoice's amount.
    if new.organisation_id is not null then
      if not found or pay.status <> 'complete' or pay.provider <> 'invoice' or pay.owner_id is not null
          or pay.amount_cents <> new.total_cents or new.paid_at is distinct from pay.completed_at
          or pay.snapshot->>'customer_invoice_id' is distinct from new.id::text
          or new.voided_by is not null or new.voided_at is not null or new.void_reason is not null then
        raise exception 'a paid sponsor invoice names its bank transfer payment of that amount' using errcode='23514';
      end if;
      return new;
    end if;
    if not found or pay.status <> 'complete' or pay.owner_id <> new.account_id
        or pay.amount_cents <> new.total_cents or new.paid_at is distinct from pay.completed_at
        or not ((pay.provider = 'ozow' and exists(select 1 from private.customer_invoice_payments l
            where l.payment_id = new.payment_id and l.invoice_id = new.id))
          or (pay.provider = 'invoice' and exists(select 1 from private.invoice_transfers t
            where t.payment_id = new.payment_id and t.customer_invoice_id = new.id and t.status = 'confirmed')))
        or new.voided_by is not null or new.voided_at is not null or new.void_reason is not null then
      raise exception 'a paid invoice names its complete payment of that account and amount' using errcode='23514';
    end if;
  elsif new.status = 'void' then
    if new.payment_id is not null or new.paid_at is not null then
      raise exception 'a void invoice has no payment' using errcode='23514';
    end if;
  end if;
  return new;
end;
$function$;
alter function internal.customer_invoice_guard() owner to postgres;
revoke all on function internal.customer_invoice_guard() from public;

CREATE OR REPLACE FUNCTION internal.erase_closed_account(p_user uuid, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare er private.account_erasures; reason text; earlier_retention text; counts jsonb := '{}'::jsonb; n integer;
begin
  if p_user is null or p_by is null or p_by not in ('staff', 'sweep') then
    raise exception 'account and erasing party required' using errcode = '22023';
  end if;
  perform internal.lock_evidence_subject(p_user);
  select * into er from private.account_erasures e where e.user_id = p_user for update;
  if not found then raise exception 'account is not closed' using errcode = 'PT404', detail = 'account_not_closed'; end if;
  if er.erased_at is not null or er.erase_after > statement_timestamp() then
    return internal.account_erasure_state(p_user);
  end if;
  reason := internal.account_erasure_hold(p_user);
  if reason is not null then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = reason
      where user_id = p_user;
    return internal.account_erasure_state(p_user);
  end if;
  earlier_retention := coalesce(pg_catalog.current_setting('vm.retention', true), '');
  perform pg_catalog.set_config('vm.retention', 'on', true);
  perform pg_catalog.set_config('vm.erasure', p_user::text, true);

  select count(*) into n from private.enquiries q where q.owner_id = p_user or q.sender_account_id = p_user;
  counts := counts || jsonb_build_object('enquiries', n);
  -- Enquiries the account sent, with the other owner's notice and email.
  with gone as (
    delete from private.enquiries q where q.sender_account_id = p_user returning q.id
  ), notices as (
    delete from private.notifications x using gone where x.kind = 'enquiry_received' and x.subject_id = gone.id
  )
  delete from private.outbox_events o using gone where o.kind = 'enquiry_received' and o.subject_id = gone.id;
  -- Sponsored places first: deleting a place returns its grant.
  delete from private.organisation_sponsorships s where s.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sponsored_places', n);
  -- Posts, with their edit copies, contacts, media links, search documents,
  -- received enquiries and everything else that belongs to a post.
  delete from private.posts p where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('posts', n);
  delete from private.event_submissions e where e.owner_id = p_user;
  delete from private.enquiries q where q.owner_id = p_user;
  delete from private.notifications x where x.account_id = p_user;
  delete from private.outbox_events o where o.owner_id = p_user;
  delete from private.profiles x where x.account_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('profile', n);
  -- Likes made signed in (20261119172135_post_views_and_likes.sql).
  delete from private.post_likes l where l.account_id = p_user;
  delete from private.frontend_form_drafts d where d.owner_id = p_user;
  delete from private.listing_price_drafts d where d.owner_id = p_user;
  delete from private.intro_trial_requests t where t.owner_id = p_user;
  delete from private.frontend_business_checks b where b.owner_id = p_user;
  delete from private.organisation_admins a where a.account_id = p_user;
  delete from private.organisation_applications a where a.applicant_id = p_user;
  -- 20261203200027: the member's organisation links (their sponsored places
  -- go with them) and institution registrations. A registration's letter
  -- case closes; the letter file and the case follow the verification
  -- retention.
  delete from private.organisation_affiliations f where f.account_id = p_user;
  update private.evidence_cases c set status = 'closed', claimed_by = null, claim_expires_at = null,
      claim_nonce = null, version = least(c.version::bigint+1,2147483647)::integer
    where c.subject_id = p_user and c.kind = 'registration' and c.status = 'open';
  delete from private.organisation_registrations r where r.applicant_id = p_user;
  delete from private.entitlement_members m where m.member_id = p_user or m.added_by = p_user
    or m.entitlement_id in (select e.id from private.entitlements e where e.owner_id = p_user);
  delete from private.frontend_post_commands c where c.owner_id = p_user;
  delete from private.frontend_post_action_receipts r where r.owner_id = p_user;
  delete from private.account_acquisitions a where a.account_id = p_user;
  delete from private.communication_choice_events c where c.account_id = p_user;
  delete from private.signup_terms_acceptances a where a.account_id = p_user;
  delete from private.posting_terms_acceptances a where a.owner_id = p_user;
  -- Member invitations (20261120040242_signup_mode_member_invitations.sql):
  -- the one the account used and any for its address, with their history.
  delete from private.member_invitation_events e where e.email in (
    select m.email from private.member_invitations m where m.claimed_by = p_user
    union select lower(u.email) from auth.users u where u.id = p_user and u.email is not null);
  delete from private.member_invitations m where m.claimed_by = p_user
    or m.email = (select lower(u.email) from auth.users u where u.id = p_user);
  delete from private.verification_localities l where l.owner_id = p_user;
  -- Photos and videos nothing kept still uses: queued for deletion from
  -- storage now (the media cleanup job deletes the objects).
  update private.media_objects m set state = 'cleanup_required', cleanup_lease_until = null
    where m.owner_id = p_user and m.state in ('intent', 'ready', 'rejected') and not internal.media_object_in_use(m.id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('media_queued', n);

  -- Paid time ends; payment records stay for their tax years, no longer
  -- linked to the account.
  update private.entitlements e set status = 'revoked', revoked_reason = 'account_erased'
    where e.owner_id = p_user and e.status <> 'revoked';
  update private.trial_identities t set owner_id = null, entitlement_id = null,
      detached_at = er.closed_at, retain_until = er.closed_at + interval '3 years'
    where t.owner_id = p_user;
  update private.post_activations a set owner_id = null where a.owner_id = p_user;
  update private.entitlements e set owner_id = null where e.owner_id = p_user;
  update private.payments p set owner_id = null where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('payments_unlinked', n);
  update private.customer_invoices i set account_id = null where i.account_id = p_user;
  update private.invoice_transfers t set account_id = null where t.account_id = p_user;
  update private.payment_refund_requests r set account_id = null where r.account_id = p_user;
  update private.partner_commissions c set referred_account_id = null where c.referred_account_id = p_user;
  update private.individual_slot_limits l set account_id = null where l.account_id = p_user;
  update private.slot_packages k set owner_id = null where k.owner_id = p_user;
  -- Package invoice requests (20261119025106): an open one is withdrawn (it
  -- leaves the staff queue), then every one is kept unlinked like its invoice.
  update private.package_invoice_requests r set status = 'withdrawn', closed_at = statement_timestamp()
    where r.account_id = p_user and r.status in ('requested', 'awaiting_approval');
  update private.package_invoice_requests r set account_id = null where r.account_id = p_user;

  perform internal.remove_account_sign_in(p_user);
  perform pg_catalog.set_config('vm.erasure', '', true);
  perform pg_catalog.set_config('vm.retention', earlier_retention, true);
  update private.account_erasures set erased_at = statement_timestamp(), erased_by = p_by, erased_counts = counts,
      blocked_at = null, blocked_reason = null, auth_checked_at = statement_timestamp()
    where user_id = p_user;
  -- Deleting the Auth user never undoes the finished erasure: a failure is
  -- recorded and the daily check tries again.
  begin
    if internal.remove_erased_auth_user(p_user) then
      update private.account_erasures set auth_removed_at = statement_timestamp() where user_id = p_user;
    end if;
  exception when others then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = 'error',
        blocked_detail = sqlstate
      where user_id = p_user;
  end;
  return internal.account_erasure_state(p_user);
end;
$function$;
alter function internal.erase_closed_account(uuid,text) owner to postgres;
revoke all on function internal.erase_closed_account(uuid,text) from public;

CREATE OR REPLACE FUNCTION internal.execute_frontend_organisation_action(p_org uuid, p_item uuid, p_action text, p_value text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.organisation_actor(p_org);result jsonb;o private.organisations;inv private.organisation_invites;
begin
  if p_action='decide' then
    if not exists(select 1 from private.organisation_applications a where a.id=p_item and a.organisation_id=p_org)
      then raise exception 'represented organisation application unavailable' using errcode='PT404',detail='application_unavailable';end if;
    result:=internal.org_decide_application(p_item,p_value,p_note);
  elsif p_action in('revoke','set_type','sponsor','set_member_until') then
    if not exists(select 1 from private.organisation_affiliations a where a.id=p_item and a.organisation_id=p_org)
      then raise exception 'represented affiliation unavailable' using errcode='PT404',detail='affiliation_unavailable';end if;
    if p_action='sponsor' then
      if p_value is null or p_value not in('founding','organisation') then raise exception 'valid funding source required' using errcode='22023',detail='sponsorship_invalid';end if;
      result:=internal.sponsor_business(p_item,p_note);
      if result->>'sponsor_type' is distinct from p_value
        then raise exception 'the current programme funding changed' using errcode='PT409',detail='programme_inactive';end if;
    elsif p_action='revoke' then
      -- The reason (5 to 500 characters) is what the business sees.
      result:=internal.org_update_affiliation(p_item,'revoke',coalesce(p_note,p_value));
    else result:=internal.org_update_affiliation(p_item,p_action,p_value);end if;
  elsif p_action='end_sponsorship' then
    if not exists(select 1 from private.organisation_sponsorships s where s.id=p_item and s.organisation_id=p_org)
      then raise exception 'represented sponsorship unavailable' using errcode='PT404',detail='sponsorship_unavailable';end if;
    result:=internal.end_sponsorship(p_item,p_note);
  elsif p_action='invite_business' then
    -- A single-use business invitation link for 14 days; the website keeps
    -- the token and sends only its hash. Accepting it is the organisation's
    -- approval (api.join_organisation_by_invite).
    if p_item is not null or p_value is null or p_value !~ '^[a-f0-9]{64}$'
      then raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid';end if;
    select * into o from private.organisations where id=p_org for update;
    actor:=internal.organisation_actor(p_org);
    if o.programme_status in('suspended','ended') or o.agreement_accepted_at is null then
      raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
    if (select count(*) from private.organisation_invites i where i.organisation_id=p_org and i.purpose='business'
        and i.accepted_at is null and i.revoked_at is null and i.expires_at>statement_timestamp())>=200 then
      raise exception 'too many open invitations' using errcode='PT429',detail='invite_limit'; end if;
    begin
      insert into private.organisation_invites(organisation_id,purpose,email,token_hash,invited_by,expires_at)
        values(p_org,'business',null,p_value,actor,statement_timestamp()+interval '14 days') returning * into inv;
    exception when unique_violation then
      raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid';
    end;
    perform internal.record_organisation_event(p_org,actor,'business_invited',inv.id,null);
    result:=jsonb_build_object('invite_id',inv.id,'expires_at',inv.expires_at);
  elsif p_action='accept_agreement' then
    -- One click (or a typed name, p_note) accepts the current agreement; the
    -- organisation is not listed before this.
    if p_item is not null or p_value is null or p_value not in('sponsor-agreement-v1','institution-agreement-v1')
      or (p_note is not null and not internal.plain_text_valid(p_note,2,160,false))
      then raise exception 'valid agreement required' using errcode='22023',detail='agreement_invalid';end if;
    select * into o from private.organisations where id=p_org for update;
    actor:=internal.organisation_actor(p_org);
    if o.agreement_version is distinct from p_value then
      update private.organisations set agreement_version=p_value,agreement_accepted_at=statement_timestamp(),
        agreement_accepted_by=actor,revision=revision+1,updated_at=statement_timestamp() where id=p_org returning * into o;
      perform internal.record_organisation_event(p_org,actor,'agreement_accepted',p_org,
        p_value||coalesce(' signed '||p_note,''));
    end if;
    result:=jsonb_build_object('agreement_version',o.agreement_version,'accepted_at',o.agreement_accepted_at);
  else raise exception 'valid organisation action required' using errcode='22023',detail='organisation_invalid';end if;
  perform internal.organisation_actor(p_org);return result;
end$function$;
alter function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) owner to postgres;
revoke all on function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) from public;
grant execute on function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.finish_sponsorship(p_id uuid, p_status text, p_reason text, p_actor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s private.organisation_sponsorships; run_out timestamptz;
begin
  select * into s from private.organisation_sponsorships where id=p_id for update nowait;
  if not found or s.status not in('active','waitlisted') then return false; end if;
  -- Notice period: an ended place stops tagging the post
  -- at once, but the post stays live to the end of its current 30 days; the
  -- sweep releases the place after that. A revoked place (programme
  -- suspended, owner account unavailable) is released at once.
  if p_status='ended' and s.entitlement_id is not null then
    select least(e.ends_at,a.activated_at+interval '30 days'*greatest(1,ceil(extract(epoch from
        (statement_timestamp()-a.activated_at))/2592000.0)))
      into run_out
      from private.entitlements e join private.post_activations a on a.entitlement_id=e.id and a.released_at is null
      where e.id=s.entitlement_id and e.status='active'
      order by a.activated_at limit 1;
  end if;
  if run_out is not null and run_out>statement_timestamp() then
    -- The funded post is not being changed elsewhere (as a release checks).
    perform p.id from private.posts p where p.id in(select a.post_id from private.post_activations a
      where a.entitlement_id=s.entitlement_id and a.released_at is null) order by p.id for update of p nowait;
    perform 1 from private.entitlements e where e.id=s.entitlement_id for update nowait;
    update private.entitlements set ends_at=run_out where id=s.entitlement_id and ends_at>run_out;
  else
    perform internal.release_sponsorship_entitlement(s.entitlement_id);
  end if;
  update private.organisation_sponsorships set status=p_status,ended_at=statement_timestamp(),ended_by=p_actor,
    end_reason=p_reason where id=s.id;
  if s.status='active' then
    perform internal.notify_account(s.owner_id,'organisation_sponsorship_ended',s.id,s.post_id,s.organisation_id);
    perform internal.queue_organisation_email('organisation_membership_ended',s.affiliation_id,s.owner_id,
      'organisation_place_ended:'||s.id);
  end if;
  return s.status='active';
exception when lock_not_available then
  raise exception 'sponsorship is busy; retry the operation' using errcode='PT409',detail='sponsorship_busy';
end;
$function$;
alter function internal.finish_sponsorship(uuid,text,text,uuid) owner to postgres;
revoke all on function internal.finish_sponsorship(uuid,text,text,uuid) from public;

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

CREATE OR REPLACE FUNCTION internal.get_frontend_affiliation_workspace(p_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();result jsonb;
begin
  if p_slug is not null and (length(p_slug) not between 3 and 60 or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    then raise exception 'valid organisation slug required' using errcode='22023',detail='organisation_invalid';end if;
  -- The member's own posts in every section (a request is sent from one of
  -- them); links are to the account, active ones and those ended in the last
  -- 90 days with the organisation's reason.
  select jsonb_build_object('account_id',actor,
    'businesses',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(p.title,'Post'),'status',p.status)
      order by p.created_at desc,p.id) from (
        select * from private.posts p0 where p0.owner_id=actor and p0.kind in('listing','business','event')
          and p0.edit_of is null and p0.status<>'archived'
        order by p0.created_at desc,p0.id limit 1000)p),'[]'::jsonb),
    'applications',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'organisation_id',a.organisation_id,'business_id',a.post_id,
      'status',a.status,'info_request',a.info_request,'decision_note',a.decision_note,'created_at',a.created_at,
      'organisations',jsonb_build_object('name',o.name,'slug',o.slug)) order by a.created_at desc,a.id)
      from (select * from private.organisation_applications x where x.applicant_id=actor
        order by x.created_at desc,x.id limit 100)a join private.organisations o on o.id=a.organisation_id),'[]'::jsonb),
    'affiliations',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'organisation_id',a.organisation_id,'business_id',a.post_id,
      'confirmed_at',a.confirmed_at,'status',a.status,'label',internal.affiliation_label(a.affiliation_type,o.name,pr.name),
      'member_until',a.member_until,'revoked_at',a.revoked_at,'revoke_reason',a.revoke_reason,
      'can_leave',a.status='active',
      'organisations',jsonb_build_object('name',o.name,'slug',o.slug,'affiliation_wording',o.affiliation_wording))
      order by a.status<>'active',a.confirmed_at desc,a.id) from (
        select x.* from private.organisation_affiliations x
        where x.account_id=actor and (x.status='active' or x.revoked_at>statement_timestamp()-interval '90 days')
        order by x.status<>'active',x.confirmed_at desc,x.id limit 1000)a join private.organisations o on o.id=a.organisation_id
        left join private.organisation_programmes pr on pr.id=a.programme_id),'[]'::jsonb),
    'administered',coalesce((select jsonb_agg(jsonb_build_object('name',o.name,'slug',o.slug,'programme_status',o.programme_status)
      order by o.name,o.slug) from private.organisation_admins a join private.organisations o on o.id=a.organisation_id
      where a.account_id=actor and o.programme_status<>'ended'),'[]'::jsonb),
    'preselected',(select jsonb_build_object('slug',o.slug,'name',o.name) from private.organisations o
      where o.slug=p_slug and internal.organisation_listed(o))
  ) into result;
  perform internal.price_draft_actor();return result;
end$function$;
alter function internal.get_frontend_affiliation_workspace(text) owner to postgres;
revoke all on function internal.get_frontend_affiliation_workspace(text) from public;
grant execute on function internal.get_frontend_affiliation_workspace(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_frontend_organisation_dashboard(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();o private.organisations;viewer_role text;result jsonb;
begin
  if p_slug is null or length(p_slug) not between 3 and 60 or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    then raise exception 'valid organisation slug required' using errcode='22023',detail='organisation_invalid';end if;
  select o0.* into o from private.organisations o0 join private.organisation_admins a on a.organisation_id=o0.id
    where o0.slug=p_slug and a.account_id=actor;
  if not found then return null;end if;
  perform internal.organisation_actor(o.id);
  select a.role into viewer_role from private.organisation_admins a where a.organisation_id=o.id and a.account_id=actor;
  if viewer_role is null then return null;end if;
  select jsonb_build_object('account_id',actor,'id',o.id,'slug',o.slug,'name',o.name,'viewer_role',viewer_role,
    'programme_status',o.programme_status,'starts_at',o.programme_starts_at,'ends_at',o.programme_ends_at,
    'sponsored_capacity',o.sponsored_capacity,'admin_limit',o.admin_limit,'is_public',o.is_public,
    'affiliation_wording',o.affiliation_wording,
    -- The console's agreement card: an institution (membership only) or a
    -- sponsor accepts its agreement once before its page is listed.
    'organisation_type',o.organisation_type,'agreement_version',o.agreement_version,
    'agreement_accepted_at',o.agreement_accepted_at,
    'applications',(select jsonb_build_object('pending',count(*) filter(where a.status='submitted'),
      'moreInfo',count(*) filter(where a.status='more_info_required'),'approved',count(*) filter(where a.status='approved'),
      'declined',count(*) filter(where a.status='declined')) from private.organisation_applications a where a.organisation_id=o.id),
    'affiliated',(select count(*) from private.organisation_affiliations a where a.organisation_id=o.id and a.status='active'),
    'admins',coalesce((select jsonb_agg(jsonb_build_object('user_id',a.account_id,'role',a.role,'display_name',
        case when a.account_id=actor then p.display_name else internal.profile_public_name(p.display_name) end)
      order by a.created_at,a.account_id) from private.organisation_admins a left join private.profiles p on p.account_id=a.account_id
      where a.organisation_id=o.id),'[]'::jsonb)
  ) into result;
  perform internal.price_draft_actor();
  if not exists(select 1 from private.organisation_admins a where a.organisation_id=o.id and a.account_id=actor and a.role=viewer_role)
    then return null;end if;
  return result;
end$function$;
alter function internal.get_frontend_organisation_dashboard(text) owner to postgres;
revoke all on function internal.get_frontend_organisation_dashboard(text) from public;
grant execute on function internal.get_frontend_organisation_dashboard(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_public_frontend_business_affiliations(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_post_ids is null or cardinality(p_post_ids)>100
    then raise exception 'at most 100 business ids required' using errcode='22023';end if;
  -- Every section's posts (the name is kept). The tag follows the owner's
  -- link (one link per business); it shows only where
  -- internal.organisation_tag_visible says so. "Supported by" when the
  -- organisation's sponsored place funds the post.
  return (select coalesce(jsonb_agg(q.badge order by q.post_id,q.sponsored desc,q.confirmed_at,q.id),'[]'::jsonb)
    from (select p.id post_id,(s.id is not null) sponsored,f.confirmed_at,f.id,jsonb_build_object(
    'business_id',p.id,'organisation_id',o.id,'organisation_slug',o.slug,'organisation_name',o.name,
    'logo_object_key',internal.organisation_logo_key(o),'label',internal.affiliation_label(f.affiliation_type,o.name,pr.name),
    'programme_name',pr.name,'confirmed_at',f.confirmed_at,'sponsored',s.id is not null,
    'sponsorship_label',case when s.id is not null then 'Supported by '||o.name end) badge
    from private.posts p
    join private.public_eligible_posts e on e.id=p.id
    join private.organisation_affiliations f on f.account_id=p.owner_id and f.status='active'
    join private.organisations o on o.id=f.organisation_id
    left join private.organisation_programmes pr on pr.id=f.programme_id
    left join lateral (select x.id from private.post_activations a
      join private.entitlements en on en.id=a.entitlement_id and en.source='sponsorship'
      join private.organisation_sponsorships x on x.id=en.sponsorship_id and x.organisation_id=o.id and x.status='active'
        and x.starts_at<=statement_timestamp() and x.ends_at>statement_timestamp()
      where a.post_id=p.id and a.released_at is null limit 1) s on true
    where p.id=any(p_post_ids) and internal.organisation_tag_visible(p.id,o.id)
    order by p.id,(s.id is not null) desc,f.confirmed_at,f.id limit 1000)q);
end$function$;
alter function internal.get_public_frontend_business_affiliations(uuid[]) owner to postgres;
revoke all on function internal.get_public_frontend_business_affiliations(uuid[]) from public;
grant execute on function internal.get_public_frontend_business_affiliations(uuid[]) to anon;
grant execute on function internal.get_public_frontend_business_affiliations(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_public_organisation(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('id',o.id,'slug',o.slug,'name',o.name,'organisation_type',o.organisation_type,
    'description',o.description,'programme_description',o.programme_description,'service_area',o.service_area,
    'province',o.province_id,'website',o.website,'public_email',o.public_email,'public_phone',o.public_phone,
    'logo_object_key',internal.organisation_logo_key(o),'programme_status',o.programme_status,
    'accepting_applications',o.accepting_applications and o.programme_status not in('suspended','ended'),
    'affiliation_wording',o.affiliation_wording,
    'live_businesses',(select count(distinct p.id) from private.organisation_affiliations f
      cross join lateral (select y.* from private.posts y where y.owner_id=f.account_id offset 0) p
      cross join lateral (select 1 from private.public_eligible_posts e0 where e0.id=p.id offset 0) e where f.organisation_id=o.id and f.status='active'
        and internal.organisation_tag_visible(p.id,o.id)),
    'live_by_section',(select jsonb_build_object('market',count(distinct p.id) filter(where p.area='market'),
        'business',count(distinct p.id) filter(where p.area='business'),
        'tourism_events',count(distinct p.id) filter(where p.area='tourism_events'))
      from private.organisation_affiliations f
      cross join lateral (select y.* from private.posts y where y.owner_id=f.account_id offset 0) p
      cross join lateral (select 1 from private.public_eligible_posts e0 where e0.id=p.id offset 0) e where f.organisation_id=o.id and f.status='active'
        and internal.organisation_tag_visible(p.id,o.id)),
    'programmes',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'slug',p.slug,'name',p.name,
      'description',p.description) order by p.name) from private.organisation_programmes p
      where p.organisation_id=o.id and p.active),'[]'))
  from private.organisations o where o.slug=p_slug and internal.organisation_listed(o);
$function$;
alter function internal.get_public_organisation(text) owner to postgres;
revoke all on function internal.get_public_organisation(text) from public;
grant execute on function internal.get_public_organisation(text) to anon;
grant execute on function internal.get_public_organisation(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.invite_organisation_admin(p_org uuid, p_email text, p_token_hash text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); o private.organisations; inv private.organisation_invites;
begin
  perform internal.organisation_reason(p_reason);
  if not internal.enquiry_email_valid(p_email) or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid'; end if;
  select * into o from private.organisations where id=p_org for update;
  if not found then raise exception 'organisation not found' using errcode='PT404',detail='organisation_unavailable'; end if;
  actor:=internal.staff_actor('organisation:manage');
  if o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  if exists(select 1 from private.organisation_admins a join auth.users u on u.id=a.account_id
      where a.organisation_id=o.id and lower(u.email)=p_email) then
    raise exception 'already an administrator' using errcode='PT409',detail='admin_exists'; end if;
  update private.organisation_invites set revoked_at=statement_timestamp(),revoked_by=actor
    where organisation_id=o.id and purpose='admin' and email=p_email and accepted_at is null and revoked_at is null;
  if (select count(*) from private.organisation_admins where organisation_id=o.id)
    +(select count(*) from private.organisation_invites where organisation_id=o.id and purpose='admin'
        and accepted_at is null and revoked_at is null and expires_at>statement_timestamp())>=o.admin_limit then
    raise exception 'administrator limit reached' using errcode='PT409',detail='admin_limit'; end if;
  begin
    insert into private.organisation_invites(organisation_id,purpose,email,token_hash,invited_by,expires_at)
      values(o.id,'admin',p_email,p_token_hash,actor,statement_timestamp()+interval '7 days') returning * into inv;
  exception when unique_violation then
    raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid';
  end;
  perform internal.record_organisation_event(o.id,actor,'admin_invited',inv.id,p_reason);
  return jsonb_build_object('invite_id',inv.id,'expires_at',inv.expires_at,'organisation_name',o.name);
end;
$function$;
alter function internal.invite_organisation_admin(uuid,text,text,text) owner to postgres;
revoke all on function internal.invite_organisation_admin(uuid,text,text,text) from public;
grant execute on function internal.invite_organisation_admin(uuid,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.my_organisation_links()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();
begin
  return jsonb_build_object(
    'applications',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'organisation_name',o.name,
        'organisation_slug',o.slug,'post_id',a.post_id,'post_title',p.title,'status',a.status,
        'info_request',a.info_request,'created_at',a.created_at,'updated_at',a.updated_at) order by a.created_at desc)
      from (select * from private.organisation_applications x where x.applicant_id=actor
        order by x.created_at desc limit 100) a
      join private.organisations o on o.id=a.organisation_id join private.posts p on p.id=a.post_id),'[]'),
    'affiliations',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'organisation_name',o.name,
        'organisation_slug',o.slug,'post_id',f.post_id,'post_title',p.title,
        'label',internal.affiliation_label(f.affiliation_type,o.name,pr.name),'confirmed_at',f.confirmed_at)
        order by f.confirmed_at desc)
      from private.organisation_affiliations f left join private.posts p on p.id=f.post_id
      join private.organisations o on o.id=f.organisation_id
      left join private.organisation_programmes pr on pr.id=f.programme_id
      where f.account_id=actor and f.status='active'),'[]'),
    'administers',coalesce((select jsonb_agg(jsonb_build_object('organisation_id',o.id,'organisation_name',o.name,
        'organisation_slug',o.slug,'role',x.role) order by o.name)
      from private.organisation_admins x join private.organisations o on o.id=x.organisation_id
      where x.account_id=actor),'[]'));
end;
$function$;
alter function internal.my_organisation_links() owner to postgres;
revoke all on function internal.my_organisation_links() from public;
grant execute on function internal.my_organisation_links() to authenticated;

CREATE OR REPLACE FUNCTION internal.my_sponsorships()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'post_id',s.post_id,'business_name',p.title,
      'organisation_slug',o.slug,'organisation_name',o.name,'label','Supported by','status',s.status,
      'starts_at',s.starts_at,'ends_at',s.ends_at,'ended_at',s.ended_at) order by s.created_at desc,s.id desc),'[]')
    from (select * from private.organisation_sponsorships x where x.owner_id=actor
      and (x.status in('active','waitlisted') or x.ended_at>statement_timestamp()-interval '90 days')
      order by x.created_at desc,x.id desc limit 100) s
    join private.organisations o on o.id=s.organisation_id
    left join private.posts p on p.id=s.post_id);
end;
$function$;
alter function internal.my_sponsorships() owner to postgres;
revoke all on function internal.my_sponsorships() from public;
grant execute on function internal.my_sponsorships() to authenticated;

CREATE OR REPLACE FUNCTION internal.order_account_erasure(p_request uuid, p_revision integer, p_staff uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare r private.privacy_requests; er private.account_erasures; subject uuid; linked uuid;
begin
  if p_request is null or p_staff is null or (p_revision is not null and p_revision not between 1 and 2147483646) then
    raise exception 'represented privacy request required' using errcode = '22023';
  end if;
  -- The account before the request, as closure and erasure lock them.
  select x.subject_user_id into subject from private.privacy_requests x where x.id = p_request;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select * into r from private.privacy_requests x where x.id = p_request for update;
  if not found or (p_revision is not null and r.revision <> p_revision) or r.subject_user_id is distinct from subject then
    raise exception 'privacy request changed' using errcode = 'PT409';
  end if;
  if r.type <> 'deletion' or r.status <> 'in_progress' or not r.identity_verified then
    raise exception 'verified deletion request in progress required' using errcode = 'PT409',
      detail = 'deletion_request_required';
  end if;
  if not exists (select 1 from private.staff_roles s
      join private.staff_capabilities c on c.role = s.role and c.capability = 'dsar:manage'
      join private.current_account_access a on a.id = s.user_id
      where s.user_id = p_staff and s.revoked_at is null) then
    raise exception 'privacy capability required' using errcode = '42501';
  end if;
  if p_staff = r.subject_user_id or exists (select 1 from auth.users u where u.id = p_staff
      and lower(u.email) = lower(r.requester_email)) then
    raise exception 'another staff member must process your request' using errcode = '42501';
  end if;
  select l.user_id into linked from private.account_erasure_requests l where l.request_id = r.id;
  if r.subject_user_id is null then
    if linked is null then
      raise exception 'this request names no account to erase' using errcode = 'PT409', detail = 'no_account';
    end if;
    return jsonb_build_object('request_id', r.id) || internal.account_erasure_state(linked);
  end if;
  -- One staff member is enough (owner decision C1, 1 December 2026): the
  -- identity check, the typed confirmation, a fresh authenticator code, the
  -- email to the person and the 30 days before the erasure are the safeguards.
  if exists (select 1 from private.staff_roles s where s.user_id = r.subject_user_id and s.revoked_at is null) then
    raise exception 'end the staff roles of this account first' using errcode = 'PT409', detail = 'staff_account';
  end if;
  -- Staff never wait on an organisation: one the person alone owns is
  -- suspended (its tags go at once) instead of blocking the erasure.
  with suspended as (
    update private.organisations o set programme_status = 'suspended', revision = o.revision + 1,
        updated_at = statement_timestamp()
      where o.programme_status not in ('ended', 'suspended')
        and exists(select 1 from private.organisation_admins a where a.organisation_id = o.id
          and a.account_id = r.subject_user_id and a.role = 'owner')
        and not exists(select 1 from private.organisation_admins b where b.organisation_id = o.id
          and b.account_id <> r.subject_user_id and b.role = 'owner')
      returning o.id)
  insert into private.organisation_events (organisation_id, actor_id, action, subject_id, reason)
    select x.id, p_staff, 'organisation_suspended', x.id, 'Its only owner''s account is being erased' from suspended x;
  er := internal.close_account_now(r.subject_user_id, 'staff', p_staff);
  if linked is null then
    insert into private.account_erasure_requests (request_id, user_id, linked_how, linked_by)
      values (r.id, r.subject_user_id, 'staff_ordered', p_staff);
    -- The request is answered within 7 days after the grace period ends (or
    -- after it arrived, for an account closed long before).
    update private.privacy_requests set due_by = greatest(er.erase_after, r.received_at) + interval '7 days',
        processed_by = p_staff, revision = revision + 1
      where id = r.id;
    insert into private.privacy_request_events (request_id, actor_id, action, represented_revision)
      values (r.id, p_staff, 'erasure_ordered', r.revision);
    -- One email to the person: the account is closed and is erased on the day.
    insert into private.privacy_notice_jobs (request_id, kind) values (r.id, 'erasure_ordered')
      on conflict (request_id, kind) do nothing;
    -- A new verified request supersedes an earlier rejection (a legal hold
    -- placed then still applies until staff release it).
    update private.account_erasures set rejected_at = null where user_id = r.subject_user_id;
  end if;
  if er.erased_at is null and er.erase_after <= statement_timestamp() then
    perform internal.erase_closed_account(r.subject_user_id, 'staff');
  end if;
  return jsonb_build_object('request_id', r.id) || internal.account_erasure_state(er.user_id);
end;
$function$;
alter function internal.order_account_erasure(uuid,integer,uuid) owner to postgres;
revoke all on function internal.order_account_erasure(uuid,integer,uuid) from public;

CREATE OR REPLACE FUNCTION internal.org_decide_application(p_application uuid, p_decision text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; a private.organisation_applications; o private.organisations; aff uuid; actor_identity text;
begin
  select * into a from private.organisation_applications where id=p_application;
  if not found then raise exception 'request not found' using errcode='PT404',detail='application_unavailable'; end if;
  actor:=internal.organisation_actor(a.organisation_id);
  select * into o from private.organisations where id=a.organisation_id for share;
  select * into a from private.organisation_applications where id=a.id for update;
  actor:=internal.organisation_actor(a.organisation_id);
  if a.status not in('submitted','more_info_required') then
    raise exception 'request already decided' using errcode='PT409',detail='application_state'; end if;
  if o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  if p_note is not null and not internal.plain_text_valid(p_note,1,1000,true) then
    raise exception 'note is invalid' using errcode='22023',detail='application_invalid'; end if;
  if p_decision not in('approve','decline','request_info') then
    raise exception 'unknown decision' using errcode='22023',detail='application_invalid'; end if;
  -- No one decides on their own business: not the applicant's account, and
  -- not a second account of the same person (one accepted ID review).
  actor_identity:=internal.current_verified_identity(actor);
  if a.applicant_id=actor or (actor_identity is not null
      and internal.current_verified_identity(a.applicant_id) is not distinct from actor_identity) then
    raise exception 'another administrator must decide on your own business' using errcode='PT403',detail='self_approval'; end if;
  if p_decision='approve' then
    if internal.current_verified_identity(a.applicant_id) is null then
      raise exception 'the applicant''s ID review is not accepted' using errcode='PT412',detail='verification_required'; end if;
    update private.organisation_applications set status='approved',decision_by=actor,decision_at=statement_timestamp(),
      decision_note=p_note,updated_at=statement_timestamp() where id=a.id;
    -- An institution (membership only) confirms members; a funder's
    -- programme has participants.
    insert into private.organisation_affiliations(organisation_id,programme_id,post_id,post_kind,account_id,application_id,
        affiliation_type,confirmed_by)
      values(a.organisation_id,a.programme_id,a.post_id,a.post_kind,a.applicant_id,a.id,
        case when o.programme_status='affiliation_only' then 'member' else 'participant' end,actor)
      on conflict(organisation_id,account_id) where status='active' do nothing returning id into aff;
  elsif p_decision='decline' then
    perform internal.organisation_reason(p_note);
    update private.organisation_applications set status='declined',decision_by=actor,decision_at=statement_timestamp(),
      decision_note=p_note,updated_at=statement_timestamp() where id=a.id;
  else
    if p_note is null or not internal.plain_text_valid(p_note,5,1000,true) then
      raise exception 'describe the information required' using errcode='22023',detail='application_invalid'; end if;
    update private.organisation_applications set status='more_info_required',info_request=p_note,
      updated_at=statement_timestamp() where id=a.id;
  end if;
  perform internal.notify_account(a.applicant_id,'organisation_application_decided',a.id,a.post_id,a.organisation_id);
  perform internal.queue_organisation_email('organisation_application_decided',a.id,a.applicant_id,
    'organisation_application_decided:'||a.id||':'||p_decision||':'||(select count(*) from private.organisation_events e
      where e.subject_id=a.id and e.action like 'application_%'));
  perform internal.record_organisation_event(a.organisation_id,actor,'application_'||p_decision,a.id,p_note);
  return jsonb_build_object('id',a.id,'decision',p_decision,'affiliation_id',aff);
end;
$function$;
alter function internal.org_decide_application(uuid,text,text) owner to postgres;
revoke all on function internal.org_decide_application(uuid,text,text) from public;
grant execute on function internal.org_decide_application(uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.org_list_affiliations(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.organisation_actor(p_org);
begin
  -- One row per linked business (the link is to the account), with its posts
  -- that are not archived and, for each, whether the tag shows ("Badge
  -- showing") or why not.
  return (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'post_id',f.post_id,
      'business_name',coalesce(p.title,(select x.title from private.posts x where x.owner_id=f.account_id
        and x.edit_of is null and x.status<>'archived' order by x.created_at desc,x.id limit 1),'Business'),
      'category',p.category_key,'province',p.province_id,'city',p.city_id,
      'live',exists(select 1 from private.posts x join private.public_eligible_posts e on e.id=x.id
        where x.owner_id=f.account_id),
      'affiliation_type',f.affiliation_type,'programme_name',g.name,'confirmed_at',f.confirmed_at,
      'member_until',f.member_until,
      'posts',coalesce((select jsonb_agg(jsonb_build_object('post_id',x.id,'title',x.title,'area',x.area,
          'status',x.status,'badge_showing',internal.organisation_tag_visible(x.id,f.organisation_id))
          order by x.created_at desc,x.id)
        from (select * from private.posts y where y.owner_id=f.account_id and y.edit_of is null
          and y.status not in('archived','draft') order by y.created_at desc,y.id limit 50) x),'[]'::jsonb))
      order by f.confirmed_at desc),'[]')
    from (select * from private.organisation_affiliations x where x.organisation_id=p_org and x.status='active'
      order by x.confirmed_at desc limit 500) f
    left join private.posts p on p.id=f.post_id
    left join private.organisation_programmes g on g.id=f.programme_id);
end;
$function$;
alter function internal.org_list_affiliations(uuid) owner to postgres;
revoke all on function internal.org_list_affiliations(uuid) from public;
grant execute on function internal.org_list_affiliations(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.org_update_affiliation(p_affiliation uuid, p_action text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; f private.organisation_affiliations; until date;
begin
  select * into f from private.organisation_affiliations where id=p_affiliation;
  if not found then raise exception 'affiliation not found' using errcode='PT404',detail='affiliation_unavailable'; end if;
  actor:=internal.organisation_actor(f.organisation_id);
  select * into f from private.organisation_affiliations where id=f.id for update;
  actor:=internal.organisation_actor(f.organisation_id);
  if f.status<>'active' then
    raise exception 'affiliation is not active' using errcode='PT409',detail='affiliation_state'; end if;
  if p_action='revoke' then
    perform internal.organisation_reason(p_value);
    update private.organisation_affiliations set status='revoked',revoked_at=statement_timestamp(),revoked_by=actor,
      revoke_reason=p_value where id=f.id returning * into f;
    perform internal.notify_account(f.account_id,'organisation_affiliation_ended',f.id,f.post_id,f.organisation_id);
    perform internal.queue_organisation_email('organisation_membership_ended',f.id,f.account_id,
      'organisation_membership_ended:'||f.id);
  elsif p_action='set_type' then
    -- Fixed wording only: "Member of" or "Part of the {programme} programme".
    if p_value is null or p_value not in('participant','member') then
      raise exception 'unknown affiliation type' using errcode='22023',detail='affiliation_invalid'; end if;
    update private.organisation_affiliations set affiliation_type=p_value where id=f.id returning * into f;
  elsif p_action='set_member_until' then
    -- A date from today on (South African time), or none.
    if p_value is not null and p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'valid date required' using errcode='22023',detail='affiliation_invalid'; end if;
    begin
      until:=p_value::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'valid date required' using errcode='22023',detail='affiliation_invalid';
    end;
    if until is not null and (until<internal.customer_invoice_day(statement_timestamp()) or until>internal.customer_invoice_day(statement_timestamp())+3660) then
      raise exception 'choose a date from today' using errcode='22023',detail='affiliation_invalid'; end if;
    update private.organisation_affiliations set member_until=until where id=f.id returning * into f;
  else
    raise exception 'unknown action' using errcode='22023',detail='affiliation_invalid';
  end if;
  perform internal.record_organisation_event(f.organisation_id,actor,'affiliation_'||p_action,f.id,
    case when p_action='revoke' then p_value end);
  return jsonb_build_object('id',f.id,'status',f.status,'affiliation_type',f.affiliation_type);
end;
$function$;
alter function internal.org_update_affiliation(uuid,text,text) owner to postgres;
revoke all on function internal.org_update_affiliation(uuid,text,text) from public;
grant execute on function internal.org_update_affiliation(uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.organisation_actor(p_org uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();
begin
  -- Only an ID-reviewed administrator of the organisation acts for it. Staff
  -- read organisations through their own commands and never decide for one.
  if exists(select 1 from private.organisation_admins a where a.organisation_id=p_org and a.account_id=actor)
    and internal.current_verified_identity(actor) is not null then
    return actor;
  end if;
  raise exception 'organisation administrator required' using errcode='42501';
end;
$function$;
alter function internal.organisation_actor(uuid) owner to postgres;
revoke all on function internal.organisation_actor(uuid) from public;
grant execute on function internal.organisation_actor(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.organisation_listed(o private.organisations)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Listed only once the organisation accepted its agreement (checklist items 36 and 88).
  select o.is_public and o.programme_status in('founding_trial','active_paid','affiliation_only')
    and o.agreement_accepted_at is not null;
$function$;
alter function internal.organisation_listed(private.organisations) owner to postgres;
revoke all on function internal.organisation_listed(private.organisations) from public;

CREATE OR REPLACE FUNCTION internal.organisation_sponsorship_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s record; kind text:=case new.programme_status when 'founding_trial' then 'founding'
  when 'active_paid' then 'organisation' end;
begin
  if new.programme_status is distinct from old.programme_status then
    for s in select id from private.organisation_sponsorships where organisation_id=new.id
        and status in('active','waitlisted') and sponsor_type is distinct from kind order by created_at,id loop
      -- A suspended programme ends its places at once; otherwise they run out.
      perform internal.finish_sponsorship(s.id,case when new.programme_status='suspended' then 'revoked' else 'ended' end,
        'Programme status changed',null);
    end loop;
  end if;
  perform internal.fill_sponsorship_places(new.id);
  return null;
end;
$function$;
alter function internal.organisation_sponsorship_rules() owner to postgres;
revoke all on function internal.organisation_sponsorship_rules() from public;

CREATE OR REPLACE FUNCTION internal.preview_organisation_invite(p_token_hash text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  -- for_you: the signed-in caller's confirmed email is the invited one. The
  -- server compares; the page never sees the address (only its masked form).
  select jsonb_build_object('organisation_name',o.name,'email',internal.mask_email(i.email),'expires_at',i.expires_at,
    'purpose',i.purpose,
    'for_you',i.purpose='admin' and auth.uid() is not null
      and coalesce(auth.jwt()->>'role','')='authenticated'
      and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
      and exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null
        and lower(u.email)=i.email),
    'status',case when i.accepted_at is not null then 'used' when i.revoked_at is not null then 'revoked'
      when i.expires_at<=statement_timestamp() then 'expired'
      when o.programme_status in('suspended','ended') then 'inactive' else 'open' end)
  from private.organisation_invites i join private.organisations o on o.id=i.organisation_id
  where p_token_hash ~ '^[a-f0-9]{64}$' and i.token_hash=p_token_hash;
$function$;
alter function internal.preview_organisation_invite(text) owner to postgres;
revoke all on function internal.preview_organisation_invite(text) from public;
grant execute on function internal.preview_organisation_invite(text) to anon;
grant execute on function internal.preview_organisation_invite(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.public_organisation_directory()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  -- Live tagged posts per organisation, every section, by the tag rule
  -- (internal.organisation_tag_visible): /sponsors needs this one call.
  with live as (
    select f.organisation_id,count(distinct p.id)::integer n from private.organisation_affiliations f
    join private.posts p on p.owner_id=f.account_id
    join private.public_eligible_posts e on e.id=p.id
    where f.status='active' and internal.organisation_tag_visible(p.id,f.organisation_id) group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'slug',o.slug,'name',o.name,'organisation_type',o.organisation_type,
      'programmes',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name)
        from private.organisation_programmes p where p.organisation_id=o.id and p.active),'[]'::jsonb),
      'service_area',o.service_area,'province',o.province_id,'logo_object_key',internal.organisation_logo_key(o),
      'programme_status',o.programme_status,'live_businesses',coalesce(l.n,0),
      'accepting_applications',o.accepting_applications,
      'on_strip',o.show_on_strip and internal.organisation_logo_key(o) is not null and coalesce(l.n,0)>=5,
      'on_home',o.show_on_home and internal.organisation_logo_key(o) is not null and coalesce(l.n,0)>=5)
    order by case o.programme_status when 'active_paid' then 0 when 'founding_trial' then 1 else 2 end,o.display_order,o.name),'[]')
  from (select * from private.organisations x where internal.organisation_listed(x)
    order by x.display_order,x.name limit 200) o
  left join live l on l.organisation_id=o.id;
$function$;
alter function internal.public_organisation_directory() owner to postgres;
revoke all on function internal.public_organisation_directory() from public;
grant execute on function internal.public_organisation_directory() to anon;
grant execute on function internal.public_organisation_directory() to authenticated;

CREATE OR REPLACE FUNCTION internal.public_post_affiliations(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_post_ids is null or cardinality(p_post_ids) not between 1 and 100 then
    raise exception 'between 1 and 100 post ids required' using errcode='22023'; end if;
  -- A tag shows only where internal.organisation_tag_visible says so (the
  -- owner's active link, the organisation listed, a paid or sponsored post).
  return (select coalesce(jsonb_agg(jsonb_build_object('post_id',p.id,'organisation_slug',o.slug,
      'organisation_name',o.name,'logo_object_key',internal.organisation_logo_key(o),
      'label',internal.affiliation_label(f.affiliation_type,o.name,pr.name),'programme_name',pr.name,
      'confirmed_at',f.confirmed_at) order by p.id,f.confirmed_at),'[]')
    from private.posts p
    join private.public_eligible_posts e on e.id=p.id
    join private.organisation_affiliations f on f.account_id=p.owner_id and f.status='active'
    join private.organisations o on o.id=f.organisation_id
    left join private.organisation_programmes pr on pr.id=f.programme_id
    where p.id=any(p_post_ids) and internal.organisation_tag_visible(p.id,o.id));
end;
$function$;
alter function internal.public_post_affiliations(uuid[]) owner to postgres;
revoke all on function internal.public_post_affiliations(uuid[]) from public;
grant execute on function internal.public_post_affiliations(uuid[]) to anon;
grant execute on function internal.public_post_affiliations(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION internal.public_post_sponsorships(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_post_ids is null or cardinality(p_post_ids) not between 1 and 100 then
    raise exception 'between 1 and 100 post ids required' using errcode='22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('post_id',s.post_id,'organisation_slug',o.slug,
      'organisation_name',o.name,'label','Supported by') order by s.post_id,o.name),'[]')
    from private.organisation_sponsorships s
    join private.organisations o on o.id=s.organisation_id
    join private.public_eligible_posts e on e.id=s.post_id
    where s.post_id=any(p_post_ids) and s.status='active' and s.starts_at<=statement_timestamp()
      and s.ends_at>statement_timestamp() and internal.organisation_listed(o));
end;
$function$;
alter function internal.public_post_sponsorships(uuid[]) owner to postgres;
revoke all on function internal.public_post_sponsorships(uuid[]) from public;
grant execute on function internal.public_post_sponsorships(uuid[]) to anon;
grant execute on function internal.public_post_sponsorships(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION internal.public_programme_showcases(p_placement text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_placement is null or p_placement not in('home','business','tourism','market') then
    raise exception 'unknown placement' using errcode='22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'title',v.title,'organisation_slug',v.slug,
      'organisation_name',v.name,'cards',v.cards) order by v.display_order,v.id),'[]')
    from (select s.id,s.title,s.display_order,o.slug,o.name,c.cards
      from private.programme_showcases s
      join private.organisations o on o.id=s.organisation_id
      cross join lateral (select jsonb_agg(jsonb_build_object('post_id',k.id,'title',k.title,'city',k.city_id,
          'cover_object_key',k.object_key,'sponsored',k.sponsored) order by k.sponsored desc,k.title,k.id) cards,
          count(*) n
        from (select q.* from (select p.id,p.title,p.city_id,m.object_key,
              exists(select 1 from private.post_activations a join private.entitlements en on en.id=a.entitlement_id
                join private.organisation_sponsorships x on x.id=en.sponsorship_id
                where a.post_id=p.id and a.released_at is null and x.organisation_id=o.id
                and x.status='active' and x.starts_at<=statement_timestamp()
                and x.ends_at>statement_timestamp()) sponsored
            -- Each member's own posts first, then one eligibility lookup per post
            -- (offset 0 keeps the planner from scanning every post in the view).
            from private.organisation_affiliations f
            cross join lateral (select y.* from private.posts y where y.owner_id=f.account_id offset 0) p
            cross join lateral (select 1 from private.public_eligible_posts e0 where e0.id=p.id offset 0) e
            join private.post_search_documents d on d.post_id=p.id and d.is_visible
              and (d.visible_until is null or d.visible_until>statement_timestamp())
            join private.post_media pm on pm.post_id=p.id and pm.purpose='cover'
            join private.media_objects m on m.id=pm.object_id and m.state='ready' and m.kind='image'
            where f.organisation_id=o.id and f.status='active' and internal.organisation_tag_visible(p.id,o.id)
              and (s.programme_id is null or f.programme_id=s.programme_id)
              and (s.province_id is null or p.province_id=s.province_id)
              and (s.city_id is null or p.city_id=s.city_id)) q
          where not s.sponsored_only or q.sponsored
          order by q.sponsored desc,q.title,q.id limit s.max_cards) k) c
      where s.placement=p_placement and s.enabled and s.starts_at<=statement_timestamp()
        and s.ends_at>statement_timestamp() and internal.organisation_listed(o)
        and (s.programme_id is null or exists(select 1 from private.organisation_programmes g
          where g.id=s.programme_id and g.active))
        and c.n>=3
      order by s.display_order,s.id limit 2) v);
end;
$function$;
alter function internal.public_programme_showcases(text) owner to postgres;
revoke all on function internal.public_programme_showcases(text) from public;
grant execute on function internal.public_programme_showcases(text) to anon;
grant execute on function internal.public_programme_showcases(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.remove_organisation_admin(p_org uuid, p_account uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); o private.organisations;
begin
  perform internal.organisation_reason(p_reason);
  select * into o from private.organisations where id=p_org for update;
  actor:=internal.staff_actor('organisation:manage');
  -- An organisation always keeps an owner: removing the only owner hands
  -- ownership to the longest-serving other administrator; with none, an
  -- organisation that has not ended refuses (add a second administrator).
  if o.id is not null and exists(select 1 from private.organisation_admins a
      where a.organisation_id=p_org and a.account_id=p_account and a.role='owner')
    and not exists(select 1 from private.organisation_admins a where a.organisation_id=p_org
      and a.account_id<>p_account and a.role='owner') then
    if exists(select 1 from private.organisation_admins a where a.organisation_id=p_org and a.account_id<>p_account) then
      update private.organisation_admins set role='owner' where organisation_id=p_org and account_id=(
        select a.account_id from private.organisation_admins a where a.organisation_id=p_org and a.account_id<>p_account
        order by a.created_at,a.account_id limit 1);
    elsif o.programme_status<>'ended' then
      raise exception 'the only administrator cannot be removed; add a second administrator first'
        using errcode='PT409',detail='sole_organisation_owner';
    end if;
  end if;
  delete from private.organisation_admins where organisation_id=p_org and account_id=p_account;
  if not found then raise exception 'administrator not found' using errcode='PT404',detail='admin_unavailable'; end if;
  perform internal.record_organisation_event(p_org,actor,'admin_removed',p_account,p_reason);
  return jsonb_build_object('removed',true);
end;
$function$;
alter function internal.remove_organisation_admin(uuid,uuid,text) owner to postgres;
revoke all on function internal.remove_organisation_admin(uuid,uuid,text) from public;
grant execute on function internal.remove_organisation_admin(uuid,uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.search_posts(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  req jsonb := coalesce(p_request, '{}');
  allowed text[] := array['q', 'sort', 'area', 'category', 'activity', 'province', 'city', 'price_mode',
    'min_price_cents', 'max_price_cents', 'condition', 'attributes', 'cursor', 'limit', 'offset', 'post_id', 'business_type', 'event_state', 'event_order', 'storefront', 'make',
    'organisation', 'programme', 'sponsored', 'kind', 'ids_only'];
  v_ids boolean := false;
  v_kind text;
  v_org_filter boolean := false;
  v_org uuid;
  v_programme uuid;
  v_sponsored boolean := false;
  v_sort text;
  v_offset integer := 0;
  v_post_id uuid;
  v_store uuid;
  v_store_package uuid;
  v_make text;
  v_business_type text;
  v_event_state text;
  v_event_order text;
  v_asof timestamptz := statement_timestamp();
  v_after_score numeric;
  v_limit integer := 24;
  v_q text;
  v_terms text[];
  v_tsquery tsquery;
  v_area text;
  v_category text;
  v_activity text;
  v_province text;
  v_city text;
  v_price_mode text;
  v_condition text;
  v_min bigint;
  v_max bigint;
  v_attrs jsonb := '{}';
  v_contains jsonb := '{}';
  v_ranges jsonb := '[]';
  v_signature text;
  v_cursor jsonb;
  v_after_at timestamptz;
  v_after_id uuid;
  f record;
  attr record;
  v_items jsonb;
  v_total bigint;
  v_facets jsonb;
  v_has_more boolean;
begin
  if jsonb_typeof(req) <> 'object' or octet_length(req::text) > 4096 then
    raise exception 'invalid search request' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(req) k where k <> all (allowed)) then
    raise exception 'unknown search filter' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key not in ('attributes', 'limit', 'offset', 'min_price_cents', 'max_price_cents', 'sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'string') then
    raise exception 'search filters must be strings' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key in ('sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'sponsored and ids_only must be true or false' using errcode = '22023';
  end if;
  v_ids := coalesce((req->>'ids_only')::boolean, false);

  if req ? 'limit' then
    if jsonb_typeof(req->'limit') <> 'number' or (req->>'limit') !~ '^[0-9]{1,3}$'
      or (req->>'limit')::integer not between 1 and (case when v_ids then 200 else 48 end) then
      raise exception 'limit must be 1 to 48, or 1 to 200 with ids_only' using errcode = '22023';
    end if;
    v_limit := (req->>'limit')::integer;
  end if;

  if req ? 'offset' then
    if jsonb_typeof(req->'offset') <> 'number' or (req->>'offset') !~ '^[0-9]{1,6}$'
      -- 100 pages; an organisation's list is small, so its pages are not capped.
      or ((req->>'offset')::integer > 4800 and not req ? 'organisation') or req ? 'cursor' then
      raise exception 'invalid page offset' using errcode='22023';
    end if;
    v_offset := (req->>'offset')::integer;
  end if;
  if req ? 'post_id' then
    if req->>'post_id' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid post id' using errcode='22023';
    end if;
    v_post_id := (req->>'post_id')::uuid;
  end if;
  -- A business's storefront: the live Market listings of the package it
  -- represents (internal.storefront_package). A business without one has none.
  if req ? 'storefront' then
    if req->>'storefront' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid storefront' using errcode='22023';
    end if;
    v_store := (req->>'storefront')::uuid;
    v_store_package := internal.storefront_package(v_store);
  end if;
  -- A vehicle make, matched exactly (any case); only inside a storefront.
  v_make := req->>'make';
  if v_make is not null and (v_store is null or length(v_make) not between 1 and 80) then
    raise exception 'make filter requires a storefront' using errcode='22023';
  end if;
  v_kind := req->>'kind';
  if v_kind is not null and v_kind not in ('listing','business','event') then
    raise exception 'unknown post kind' using errcode='22023';
  end if;
  -- One listed organisation's supported posts (an unknown or unlisted slug
  -- matches nothing), optionally one of its programmes or its sponsored posts.
  if req ? 'organisation' then
    if req->>'organisation' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(req->>'organisation') > 60 then
      raise exception 'invalid organisation' using errcode='22023';
    end if;
    v_org_filter := true;
    select o.id into v_org from private.organisations o
      where o.slug = req->>'organisation' and internal.organisation_listed(o);
  end if;
  if (req ? 'programme' or req ? 'sponsored') and not v_org_filter then
    raise exception 'programme and sponsored filters require an organisation' using errcode='22023';
  end if;
  if req ? 'programme' then
    if req->>'programme' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid programme' using errcode='22023';
    end if;
    v_programme := (req->>'programme')::uuid;
  end if;
  v_sponsored := coalesce((req->>'sponsored')::boolean, false);
  v_business_type := req->>'business_type';
  if v_business_type is not null and v_business_type not in
    ('mall_store','standalone_shop','home_business','mobile_service','online_only','market_stall') then
    raise exception 'invalid business type' using errcode='22023';
  end if;
  v_event_state := req->>'event_state';
  if v_event_state is not null and v_event_state not in ('active','upcoming','ongoing','ended','all') then
    raise exception 'invalid event state' using errcode='22023';
  end if;
  v_event_order := req->>'event_order';
  if v_event_order is not null and v_event_order not in ('start_asc','end_desc') then
    raise exception 'invalid event order' using errcode='22023';
  end if;
  if (v_event_order is not null or req->>'sort' in ('price_asc','price_desc')) and not(req ? 'offset') then
    raise exception 'this ordering requires page offsets' using errcode='22023';
  end if;

  if req ? 'q' then
    v_q := lower(normalize(req->>'q', NFKC));
    if length(v_q) > 200 then raise exception 'query too long' using errcode = '22023'; end if;
    select array_agg(m[1]) into v_terms from regexp_matches(v_q, '([[:alnum:]]+)', 'g') m;
    if coalesce(cardinality(v_terms), 0) > 8 or exists (select 1 from unnest(v_terms) t where length(t) > 40) then
      raise exception 'too many or too long search terms' using errcode = '22023';
    end if;
    if coalesce(cardinality(v_terms), 0) > 0 then
      -- Any-term query used only for ranking; matching requires every term.
      v_tsquery := to_tsquery('simple', array_to_string(array(select t || ':*' from unnest(v_terms) t), ' | '));
    else
      v_terms := null;
    end if;
  end if;
  v_sort := coalesce(req->>'sort', case when v_terms is null then 'newest' else 'relevance' end);
  if v_sort not in ('relevance', 'newest', 'price_asc', 'price_desc') or (v_sort = 'relevance' and v_terms is null) then
    raise exception 'sort must be relevance (with a query) or newest' using errcode = '22023';
  end if;

  v_area := req->>'area';
  if v_area is not null and v_area not in ('market', 'business', 'tourism_events') then
    raise exception 'unknown area' using errcode = '22023';
  end if;
  v_category := req->>'category';
  if v_category is not null and not exists (select 1 from private.categories c where c.key = v_category
      and (v_area is null or c.area = v_area)) then
    raise exception 'unknown category for this area' using errcode = '22023';
  end if;
  v_activity := req->>'activity';
  if v_activity is not null and (v_category is null or not exists (select 1 from private.category_activities a
      where a.category_key = v_category and a.key = v_activity)) then
    raise exception 'activity requires its category' using errcode = '22023';
  end if;
  v_province := req->>'province';
  if v_province is not null and not exists (select 1 from private.provinces p where p.id = v_province) then
    raise exception 'unknown province' using errcode = '22023';
  end if;
  v_city := req->>'city';
  if v_city is not null and (v_province is null or not exists (select 1 from private.cities c
      where c.id = v_city and c.province_id = v_province)) then
    raise exception 'city requires its province' using errcode = '22023';
  end if;
  v_price_mode := req->>'price_mode';
  v_condition := req->>'condition';
  if v_condition is not null and v_condition not in ('new','like_new','good','fair','for_parts') then
    raise exception 'unknown listing condition' using errcode='22023';
  end if;
  if v_price_mode is not null and v_price_mode not in ('amount', 'free', 'on_request') then
    raise exception 'unknown price mode' using errcode = '22023';
  end if;
  for f in select k, req->k as v from unnest(array['min_price_cents', 'max_price_cents']) k where req ? k loop
    if jsonb_typeof(f.v) <> 'number' or (f.v #>> '{}') !~ '^[0-9]{1,12}$' then
      raise exception 'price bounds must be whole cents' using errcode = '22023';
    end if;
  end loop;
  v_min := (req->>'min_price_cents')::bigint;
  v_max := (req->>'max_price_cents')::bigint;
  if (v_min is not null or v_max is not null) then
    if v_price_mode is distinct from 'amount' then
      raise exception 'price ranges apply to amount prices only' using errcode = '22023';
    end if;
    if v_min > v_max then raise exception 'minimum exceeds maximum' using errcode = '22023'; end if;
  end if;

  if req ? 'attributes' then
    v_attrs := req->'attributes';
    if jsonb_typeof(v_attrs) <> 'object' then raise exception 'attributes must be an object' using errcode = '22023'; end if;
    if v_attrs <> '{}' and v_category is null then
      raise exception 'attribute filters require a category' using errcode = '22023';
    end if;
    if v_condition is not null and v_attrs ? 'condition'
      and v_attrs->>'condition' is distinct from v_condition then
      raise exception 'conflicting condition filters' using errcode='22023';
    end if;
    for attr in select e.key, e.value from jsonb_each(v_attrs) e loop
      select cf.* into f from private.category_fields cf
        where cf.category_key = v_category and cf.key = attr.key and cf.facet_kind is not null;
      if not found then raise exception 'unknown attribute filter' using errcode = '22023'; end if;
      if f.facet_kind = 'boolean' then
        if jsonb_typeof(attr.value) <> 'boolean' then raise exception 'boolean filter expected' using errcode = '22023'; end if;
        v_contains := v_contains || jsonb_build_object(attr.key, attr.value);
      elsif f.facet_kind in ('choice', 'contains') then
        if jsonb_typeof(attr.value) <> 'string' or not coalesce(f.validation->'enum' ? (attr.value #>> '{}')
            or f.validation->'items'->'enum' ? (attr.value #>> '{}'), false) then
          raise exception 'unknown attribute choice' using errcode = '22023';
        end if;
        v_contains := v_contains || jsonb_build_object(attr.key,
          case when f.facet_kind = 'contains' then jsonb_build_array(attr.value) else attr.value end);
      else
        if jsonb_typeof(attr.value) <> 'object' or exists (select 1 from jsonb_object_keys(attr.value) k where k not in ('min', 'max'))
          or exists (select 1 from jsonb_each(attr.value) b where jsonb_typeof(b.value) <> 'number')
          or (attr.value->>'min')::numeric > (attr.value->>'max')::numeric then
          raise exception 'range filter expected' using errcode = '22023';
        end if;
        v_ranges := v_ranges || jsonb_build_array(jsonb_build_object('key', attr.key,
          'min', attr.value->'min', 'max', attr.value->'max'));
      end if;
    end loop;
  end if;

  -- The cursor is bound to every filter so a page can never continue a different query.
  v_signature := md5((req - 'cursor' - 'limit')::text);
  if req ? 'cursor' then
    begin
      v_cursor := convert_from(decode(translate(req->>'cursor', '-_', '+/'), 'base64'), 'UTF8')::jsonb;
      v_after_at := (v_cursor->>'at')::timestamptz;
      v_after_id := (v_cursor->>'id')::uuid;
      v_asof := (v_cursor->>'asof')::timestamptz;
      v_after_score := (v_cursor->>'score')::numeric;
    exception when others then
      raise exception 'invalid cursor' using errcode = '22023';
    end;
    if v_cursor->>'sig' is distinct from v_signature or v_cursor->>'sort' is distinct from v_sort
      or v_after_at is null or v_after_id is null or v_asof is null
      or (v_sort = 'relevance' and v_after_score is null) then
      raise exception 'cursor does not match this search' using errcode = '22023';
    end if;
  end if;

  with matches as (
    select d.*, e.starts_at as event_starts_at, e.ends_at as event_ends_at,
      case when v_sort = 'relevance' then round((
        0.75 * (ts_rank(d.document, v_tsquery, 32)
          + coalesce((select avg(extensions.word_similarity(t, d.search_text)) from unnest(v_terms) t), 0)) / 2
        + 0.25 / (1 + greatest(extract(epoch from (v_asof - d.published_at)), 0) / 2592000.0)
      )::numeric, 6) end as score
    from private.post_search_documents d
    left join private.business_details b on b.post_id=d.post_id
    left join private.event_details e on e.post_id=d.post_id
    where d.is_visible
      and exists(select 1 from private.public_eligible_posts eligible where eligible.id=d.post_id)
      and (v_post_id is null or d.post_id=v_post_id)
      and (v_store is null or (d.kind='listing' and exists(select 1 from private.post_activations a
        join private.entitlements c on c.id=a.entitlement_id
        where a.post_id=d.post_id and a.released_at is null and c.package_id=v_store_package)))
      and (v_make is null or exists(select 1 from private.listing_details ld
        where ld.post_id=d.post_id and lower(ld.attributes->>'make')=lower(v_make)))
      and (v_kind is null or d.kind=v_kind)
      -- The organisation's tagged posts in every section: the owner's link
      -- and internal.organisation_tag_visible (the same rule as the tag).
      and (not v_org_filter or (exists(select 1 from private.organisation_affiliations af
        join private.posts op on op.owner_id=af.account_id
        where af.organisation_id=v_org and op.id=d.post_id and af.status='active'
          and (v_programme is null or af.programme_id=v_programme))
        and internal.organisation_tag_visible(d.post_id,v_org)))
      and (not v_sponsored or exists(select 1 from private.post_activations sa
        join private.entitlements se on se.id=sa.entitlement_id and se.source='sponsorship'
        join private.organisation_sponsorships sp on sp.id=se.sponsorship_id
        where sa.post_id=d.post_id and sa.released_at is null and sp.organisation_id=v_org and sp.status='active'
          and sp.starts_at<=statement_timestamp() and sp.ends_at>statement_timestamp()))
      and (v_business_type is null or (d.kind='business' and b.business_type=v_business_type))
      and (v_event_state is null or (d.kind='event' and (
        v_event_state='all'
        or (v_event_state='active' and e.ends_at>=statement_timestamp())
        or (v_event_state='upcoming' and e.starts_at>statement_timestamp())
        or (v_event_state='ongoing' and e.starts_at<=statement_timestamp() and e.ends_at>=statement_timestamp())
        or (v_event_state='ended' and e.ends_at<statement_timestamp()))))
      and d.published_at <= v_asof
      and (d.visible_until is null or d.visible_until > statement_timestamp())
      and (v_terms is null or not exists (
        select 1 from unnest(v_terms) t
        where not (d.document @@ to_tsquery('simple', t || ':*')
          or (length(t) >= 4 and extensions.word_similarity(t, d.search_text) >= 0.5))))
      and (v_area is null or d.area = v_area)
      and (v_activity is null or d.activity_key = v_activity)
      and (v_province is null or d.province_id = v_province)
      and (v_city is null or d.city_id = v_city)
      and (v_price_mode is null or d.price_mode = v_price_mode)
      and (v_condition is null or (d.kind='listing' and d.facets->>'condition'=v_condition))
      and (v_min is null or d.price_cents >= v_min)
      and (v_max is null or d.price_cents <= v_max)
      and (v_contains = '{}' or d.facets @> v_contains)
      and not exists (
        select 1 from jsonb_array_elements(v_ranges) r
        where not (jsonb_typeof(d.facets->(r->>'key')) = 'number'
          and (r->'min' is null or (d.facets->>(r->>'key'))::numeric >= (r->>'min')::numeric)
          and (r->'max' is null or (d.facets->>(r->>'key'))::numeric <= (r->>'max')::numeric))
      )
  ),
  scoped as (
    select * from matches m where v_category is null or m.category_key = v_category
  ),
  page as (
    select * from scoped s
    where v_after_at is null
      or (v_sort = 'newest' and (s.published_at, s.post_id) < (v_after_at, v_after_id))
      or (v_sort = 'relevance' and (s.score, s.published_at, s.post_id) < (v_after_score, v_after_at, v_after_id))
    order by case when v_sort = 'relevance' then s.score end desc nulls last,
      case when v_event_order='start_asc' then s.event_starts_at end asc nulls last,
      case when v_event_order='end_desc' then s.event_ends_at end desc nulls last,
      case when v_sort='price_asc' then s.price_cents end asc nulls last,
      case when v_sort='price_desc' then s.price_cents end desc nulls last,
      s.published_at desc, s.post_id desc
    limit v_limit + 1 offset v_offset
  )
  select
    (select jsonb_object_agg(x.category_key, x.n)
      from (select m.category_key, count(*) n from matches m group by m.category_key) x),
    (select count(*) from scoped),
    (select coalesce(jsonb_agg(jsonb_build_object('id', p.post_id, 'kind', p.kind, 'area', p.area,
        'category', p.category_key, 'activity', p.activity_key, 'title', p.title, 'summary', p.summary,
        'price_mode', p.price_mode, 'price_cents', p.price_cents::text, 'price_negotiable', p.price_negotiable, 'province', p.province_id,
        'condition', case when p.kind='listing' then p.facets->>'condition' end,
        'city', p.city_id, 'locality', p.locality_label, 'published_at', p.published_at,
        'score', p.score::text)
        order by case when v_sort = 'relevance' then p.score end desc nulls last,
          case when v_event_order='start_asc' then p.event_starts_at end asc nulls last,
          case when v_event_order='end_desc' then p.event_ends_at end desc nulls last,
          case when v_sort='price_asc' then p.price_cents end asc nulls last,
          case when v_sort='price_desc' then p.price_cents end desc nulls last,
          p.published_at desc, p.post_id desc), '[]') from page p),
    (select count(*) > v_limit from page)
  into v_facets, v_total, v_items, v_has_more;
  if v_has_more then
    v_items := v_items - v_limit;
  end if;

  return jsonb_build_object(
    'items', case when v_ids then (select coalesce(jsonb_agg(x.item->'id' order by x.n), '[]')
      from jsonb_array_elements(v_items) with ordinality x(item, n)) else v_items end,
    'sort', v_sort,
    'total', v_total,
    'facets', jsonb_build_object('categories', coalesce(v_facets, '{}')),
    'next_cursor', case when v_has_more and not(req ? 'offset') then
      translate(encode(convert_to(jsonb_build_object('at', v_items->(v_limit - 1)->>'published_at',
        'id', v_items->(v_limit - 1)->>'id', 'score', v_items->(v_limit - 1)->>'score',
        'sort', v_sort, 'asof', v_asof, 'sig', v_signature)::text, 'UTF8'), 'base64'), E'+/\n', '-_')
      end
  );
end;
$function$;
alter function internal.search_posts(jsonb) owner to postgres;
revoke all on function internal.search_posts(jsonb) from public;
grant execute on function internal.search_posts(jsonb) to anon;
grant execute on function internal.search_posts(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.sponsor_business(p_affiliation uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; f private.organisation_affiliations; o private.organisations; owner uuid; open_count integer;
  s private.organisation_sponsorships; place_post uuid;
begin
  perform internal.organisation_reason(p_reason);
  select * into f from private.organisation_affiliations where id=p_affiliation;
  if not found then raise exception 'affiliation not found' using errcode='PT404',detail='affiliation_unavailable'; end if;
  actor:=internal.organisation_actor(f.organisation_id);
  select * into f from private.organisation_affiliations where id=f.id for update;
  select * into o from private.organisations where id=f.organisation_id for update;
  actor:=internal.organisation_actor(o.id);
  if f.status<>'active' then
    raise exception 'affiliation is not active' using errcode='PT409',detail='affiliation_state'; end if;
  if o.programme_status not in('founding_trial','active_paid') then
    raise exception 'programme has no sponsored places' using errcode='PT409',detail='programme_inactive'; end if;
  -- The place funds the post the business applied from, or else its newest
  -- post that is not archived (a link made by invitation names no post).
  owner:=f.account_id;
  select p.id into place_post from private.posts p where p.owner_id=owner and p.edit_of is null
      and p.status not in('archived','sold')
    order by p.id=f.post_id desc,p.created_at desc,p.id limit 1;
  if place_post is null then
    raise exception 'the business has no post to fund' using errcode='PT409',detail='sponsorship_owner_unavailable'; end if;
  if owner is null or not exists(select 1 from private.current_account_access u where u.id=owner) then
    raise exception 'business owner unavailable' using errcode='PT409',detail='sponsorship_owner_unavailable'; end if;
  if owner=actor or internal.current_verified_identity(owner) is not distinct from internal.current_verified_identity(actor) then
    raise exception 'own business cannot be sponsored' using errcode='42501',detail='self_sponsorship'; end if;
  if exists(select 1 from private.organisation_sponsorships x where x.affiliation_id=f.id
      and x.status in('active','waitlisted')) then
    raise exception 'business already sponsored or waiting' using errcode='PT409',detail='sponsorship_exists'; end if;
  select count(*) into open_count from private.organisation_sponsorships x where x.organisation_id=o.id
    and x.status in('active','waitlisted');
  if open_count>=o.sponsored_capacity+500 then
    raise exception 'waiting list is full' using errcode='PT409',detail='sponsorship_waitlist_full'; end if;
  insert into private.organisation_sponsorships(organisation_id,affiliation_id,post_id,owner_id,sponsor_type,requested_by)
    values(o.id,f.id,place_post,owner,case o.programme_status when 'founding_trial' then 'founding' else 'organisation' end,
      actor) returning * into s;
  perform internal.record_organisation_event(o.id,actor,'sponsorship_requested',s.id,p_reason);
  perform internal.fill_sponsorship_places(o.id);
  actor:=internal.organisation_actor(o.id);
  select * into s from private.organisation_sponsorships where id=s.id;
  return jsonb_build_object('id',s.id,'status',s.status,'sponsor_type',s.sponsor_type,'ends_at',s.ends_at);
end;
$function$;
alter function internal.sponsor_business(uuid,text) owner to postgres;
revoke all on function internal.sponsor_business(uuid,text) from public;
grant execute on function internal.sponsor_business(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.staff_get_organisation(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); o private.organisations;
begin
  select * into o from private.organisations where id=p_id;
  if not found then return null; end if;
  return to_jsonb(o)-'created_by'-'logo_permission_by'||jsonb_build_object(
    'logo_object_key',(select m.object_key from private.media_objects m where m.id=o.logo_object_id),
    'admins',coalesce((select jsonb_agg(jsonb_build_object('account_id',a.account_id,'role',a.role,
      'display_name',internal.profile_public_name(p.display_name),'created_at',a.created_at) order by a.created_at)
      from private.organisation_admins a left join private.profiles p on p.account_id=a.account_id
      where a.organisation_id=o.id),'[]'),
    'open_invites',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'email',internal.mask_email(i.email),
      'expires_at',i.expires_at) order by i.created_at) from private.organisation_invites i
      where i.organisation_id=o.id and i.purpose='admin' and i.accepted_at is null and i.revoked_at is null
        and i.expires_at>statement_timestamp()),'[]'),
    'programmes',coalesce((select jsonb_agg(jsonb_build_object('id',pr.id,'slug',pr.slug,'name',pr.name,
      'active',pr.active) order by pr.name) from private.organisation_programmes pr where pr.organisation_id=o.id),'[]'),
    'active_affiliations',(select count(*) from private.organisation_affiliations f
      where f.organisation_id=o.id and f.status='active'),
    'open_applications',(select count(*) from private.organisation_applications a
      where a.organisation_id=o.id and a.status in('submitted','more_info_required')),
    -- Its sponsor invoices (20261203200027_sponsors_and_institutions.sql).
    'invoices',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'invoice_number',i.invoice_number,
      'status',i.status,'places',i.slots,'term_days',(select v.duration_days*i.unit_price_cents/v.price_cents
        from private.plan_versions v where v.id=i.plan_version_id),'total_cents',i.total_cents,
      'purchase_order',i.purchase_order,'issued_at',i.issued_at,'due_on',i.due_on,'paid_at',i.paid_at)
      order by i.issued_at desc) from private.customer_invoices i where i.organisation_id=o.id),'[]'),
    'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'note',n.note,'created_at',n.created_at)
      order by n.created_at desc) from (select * from private.organisation_notes n where n.organisation_id=o.id
      order by n.created_at desc limit 50) n),'[]'));
end;
$function$;
alter function internal.staff_get_organisation(uuid) owner to postgres;
revoke all on function internal.staff_get_organisation(uuid) from public;
grant execute on function internal.staff_get_organisation(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.start_sponsorship(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s private.organisation_sponsorships; o private.organisations; ends timestamptz; ent uuid; fingerprint text;
  place_area text;
begin
  select * into s from private.organisation_sponsorships where id=p_id for update;
  if not found or s.status<>'waitlisted' then return false; end if;
  perform internal.lock_verification_subject(s.owner_id);
  select * into o from private.organisations where id=s.organisation_id;
  ends:=coalesce(o.programme_ends_at,statement_timestamp()+interval '180 days');
  -- The place is in the section of the post it funds (a guesthouse gets a
  -- Tourism & Events place).
  select p.area into place_area from private.posts p where p.id=s.post_id and p.owner_id=s.owner_id;
  if place_area is null or not exists(select 1 from private.organisation_affiliations f
      where f.id=s.affiliation_id and f.status='active' and f.account_id=s.owner_id)
    or not exists(select 1 from private.current_account_access u where u.id=s.owner_id)
    or ends<=statement_timestamp() + interval '1 day' then
    update private.organisation_sponsorships set status='revoked',ended_at=statement_timestamp(),
      end_reason='Sponsorship basis no longer valid' where id=s.id;
    return false;
  end if;
  insert into private.entitlements(owner_id,source,area,sponsorship_id,slot_capacity,activations_per_period,
      activation_period_days,max_photos,max_videos,starts_at,ends_at)
    values(s.owner_id,'sponsorship',place_area,s.id,1,10,30,10,1,statement_timestamp(),ends)
    returning id into ent;
  update private.organisation_sponsorships set status='active',starts_at=statement_timestamp(),ends_at=ends,
    entitlement_id=ent where id=s.id;
  fingerprint:=internal.current_verified_identity(s.owner_id);
  if fingerprint is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(fingerprint,2701));
    insert into private.trial_identities(identity_hmac,owner_id,entitlement_id) values(fingerprint,s.owner_id,ent)
      on conflict(identity_hmac) do nothing;
  end if;
  perform internal.notify_account(s.owner_id,'organisation_sponsorship_activated',s.id,s.post_id,s.organisation_id);
  return true;
end;
$function$;
alter function internal.start_sponsorship(uuid) owner to postgres;
revoke all on function internal.start_sponsorship(uuid) from public;

CREATE OR REPLACE FUNCTION internal.sweep_sponsorships(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s record; o record; f record; ended integer:=0; started integer:=0; lapsed integer:=0; warned integer:=0;
  released integer:=0; places_ended integer:=0; today date:=internal.customer_invoice_day(statement_timestamp());
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'limit 1 to 1000' using errcode='22023'; end if;
  for s in select x.id,x.organisation_id,
        case when exists(select 1 from private.current_account_access u where u.id=x.owner_id)
          then 'ended' else 'revoked' end as next_status
      from private.organisation_sponsorships x join private.organisations g on g.id=x.organisation_id
      where x.status='active' and (x.ends_at<=statement_timestamp() or g.programme_ends_at<=statement_timestamp()
        or not exists(select 1 from private.current_account_access u where u.id=x.owner_id))
      order by x.ends_at,x.id limit p_limit loop
    perform 1 from private.organisations g where g.id=s.organisation_id for update;
    if internal.finish_sponsorship(s.id,s.next_status,
        case s.next_status when 'ended' then 'Sponsorship period ended' else 'Owner account unavailable' end,null) then
      ended:=ended+1; end if;
  end loop;
  -- A place that ran out (its post's last 30 days ended) is released.
  for s in select x.entitlement_id from private.organisation_sponsorships x
      join private.entitlements e on e.id=x.entitlement_id
      where x.status in('ended','revoked') and e.status='active' and e.ends_at<=statement_timestamp()
      order by e.ends_at,e.id limit p_limit loop
    perform internal.release_sponsorship_entitlement(s.entitlement_id);
    released:=released+1;
  end loop;
  -- A membership ends on its "member until" day; the business is emailed 14
  -- days before (once per link and date, recorded in organisation_events).
  for f in select x.id,x.organisation_id from private.organisation_affiliations x
      where x.status='active' and x.member_until is not null and x.member_until<=today
      order by x.member_until,x.id limit p_limit loop
    update private.organisation_affiliations set status='ended',revoked_at=statement_timestamp(),
      revoke_reason='Membership date ended' where id=f.id and status='active';
    perform internal.record_organisation_event(f.organisation_id,
      (select a.confirmed_by from private.organisation_affiliations a where a.id=f.id),
      'affiliation_member_until_ended',f.id,null);
    perform internal.queue_organisation_email('organisation_membership_ended',f.id,
      (select a.account_id from private.organisation_affiliations a where a.id=f.id),'organisation_membership_ended:'||f.id);
    lapsed:=lapsed+1;
  end loop;
  for f in select x.id,x.organisation_id,x.account_id,x.member_until,x.confirmed_by from private.organisation_affiliations x
      where x.status='active' and x.member_until is not null and x.member_until<=today+14 and x.member_until>today
        and not exists(select 1 from private.organisation_events v where v.organisation_id=x.organisation_id
          and v.subject_id=x.id and v.action='membership_ending_notice' and v.reason=x.member_until::text)
      order by x.member_until,x.id limit p_limit loop
    perform internal.record_organisation_event(f.organisation_id,f.confirmed_by,'membership_ending_notice',f.id,
      f.member_until::text);
    perform internal.queue_organisation_email('organisation_membership_ending',f.id,f.account_id,
      'organisation_membership_ending:'||f.id||':'||f.member_until);
    warned:=warned+1;
  end loop;
  -- A sponsor invoice's places end on their own date (add on): while the
  -- programme runs on, they are taken off once (recorded in
  -- organisation_events); places already running finish their own term. Only
  -- an invoice whose places were part of the current run counts: one that
  -- ended before the programme started again holds none of its places.
  for f in select i.id,i.organisation_id,i.slots,(p.snapshot->>'marked_by')::uuid as marked_by
      from private.customer_invoices i join private.payments p on p.id=i.payment_id
      join private.organisations g on g.id=i.organisation_id
      where i.organisation_id is not null and i.status='paid'
        and (p.snapshot->>'places_until')::timestamptz<=statement_timestamp()
        and (p.snapshot->>'places_until')::timestamptz>g.programme_starts_at
        and g.programme_status='active_paid' and g.programme_ends_at>statement_timestamp()
        and not exists(select 1 from private.organisation_events v where v.organisation_id=i.organisation_id
          and v.subject_id=i.id and v.action='invoice_places_ended')
      order by i.paid_at,i.id limit p_limit loop
    -- Under the organisation's lock, a sweep running at the same time may
    -- already have taken these places off.
    perform 1 from private.organisations g where g.id=f.organisation_id for update;
    continue when exists(select 1 from private.organisation_events v where v.organisation_id=f.organisation_id
      and v.subject_id=f.id and v.action='invoice_places_ended');
    update private.organisations set sponsored_capacity=greatest(sponsored_capacity-f.slots,0),
      revision=revision+1, updated_at=statement_timestamp() where id=f.organisation_id;
    perform internal.record_organisation_event(f.organisation_id,f.marked_by,'invoice_places_ended',f.id,null);
    places_ended:=places_ended+1;
  end loop;
  for o in select g.id from private.organisations g
      where g.programme_status in('founding_trial','active_paid')
        and exists(select 1 from private.organisation_sponsorships w where w.organisation_id=g.id and w.status='waitlisted')
        and (select count(*) from private.organisation_sponsorships a where a.organisation_id=g.id
          and a.status='active')<g.sponsored_capacity
      order by g.id limit 100 loop
    perform 1 from private.organisations g where g.id=o.id for update;
    started:=started+internal.fill_sponsorship_places(o.id);
  end loop;
  return jsonb_build_object('ended',ended,'started',started,'released',released,'memberships_ended',lapsed,
    'ending_notices',warned,'invoice_places_ended',places_ended);
end;
$function$;
alter function internal.sweep_sponsorships(integer) owner to postgres;
revoke all on function internal.sweep_sponsorships(integer) from public;
grant execute on function internal.sweep_sponsorships(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.update_organisation(p_id uuid, p_expected_revision integer, p_patch jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); o private.organisations; k text; t text;
  text_keys text[]:=array['name','organisation_type','description','programme_description','service_area','province_id',
    'website','public_email','public_phone','programme_status','affiliation_wording','sponsorship_wording',
    'authority_check_note'];
  bool_keys text[]:=array['is_public','accepting_applications','show_on_strip','show_on_home'];
  int_keys text[]:=array['sponsored_capacity','admin_limit','display_order'];
  time_keys text[]:=array['programme_starts_at','programme_ends_at'];
begin
  perform internal.organisation_reason(p_reason);
  if p_expected_revision is null or p_expected_revision not between 1 and 2147483646
    or jsonb_typeof(p_patch) is distinct from 'object' or p_patch='{}'::jsonb then
    raise exception 'organisation details are invalid' using errcode='22023',detail='organisation_invalid'; end if;
  for k,t in select key,jsonb_typeof(value) from jsonb_each(p_patch) loop
    if not((k=any(text_keys) and t in('string','null')) or (k=any(bool_keys) and t='boolean')
      or (k=any(int_keys) and t='number') or (k=any(time_keys) and t in('string','null'))) then
      raise exception 'organisation details are invalid' using errcode='22023',detail='organisation_invalid'; end if;
  end loop;
  select * into o from private.organisations where id=p_id for update;
  if not found then raise exception 'organisation not found' using errcode='PT404',detail='organisation_unavailable'; end if;
  actor:=internal.staff_actor('organisation:manage');
  if o.revision<>p_expected_revision then
    raise exception 'organisation changed; reload it' using errcode='PT409',detail='organisation_changed'; end if;
  -- No new free founding pilot: an organisation already on one keeps it.
  if p_patch->>'programme_status'='founding_trial' and o.programme_status<>'founding_trial' then
    raise exception 'the founding pilot is closed' using errcode='22023',detail='organisation_invalid'; end if;
  -- The authority check (who checked, when, how): a letter on letterhead and
  -- a call to the organisation's switchboard, in the note.
  if p_patch ? 'authority_check_note' and p_patch->>'authority_check_note' is not null
    and not internal.plain_text_valid(p_patch->>'authority_check_note',5,500,true) then
    raise exception 'organisation details are invalid' using errcode='22023',detail='organisation_invalid'; end if;
  begin
    update private.organisations x set
      name=case when p_patch?'name' then p_patch->>'name' else x.name end,
      organisation_type=case when p_patch?'organisation_type' then p_patch->>'organisation_type' else x.organisation_type end,
      description=case when p_patch?'description' then p_patch->>'description' else x.description end,
      programme_description=case when p_patch?'programme_description' then p_patch->>'programme_description' else x.programme_description end,
      service_area=case when p_patch?'service_area' then p_patch->>'service_area' else x.service_area end,
      province_id=case when p_patch?'province_id' then p_patch->>'province_id' else x.province_id end,
      website=case when p_patch?'website' then p_patch->>'website' else x.website end,
      public_email=case when p_patch?'public_email' then p_patch->>'public_email' else x.public_email end,
      public_phone=case when p_patch?'public_phone' then p_patch->>'public_phone' else x.public_phone end,
      programme_status=case when p_patch?'programme_status' then p_patch->>'programme_status' else x.programme_status end,
      -- Tag wording is fixed: the wording keys are accepted and ignored.
      authority_checked_at=case when p_patch?'authority_check_note' then case when p_patch->>'authority_check_note' is null
        then null else statement_timestamp() end else x.authority_checked_at end,
      authority_checked_by=case when p_patch?'authority_check_note' then case when p_patch->>'authority_check_note' is null
        then null else actor end else x.authority_checked_by end,
      authority_check_note=case when p_patch?'authority_check_note' then p_patch->>'authority_check_note'
        else x.authority_check_note end,
      is_public=case when p_patch?'is_public' then (p_patch->>'is_public')::boolean else x.is_public end,
      accepting_applications=case when p_patch?'accepting_applications' then (p_patch->>'accepting_applications')::boolean else x.accepting_applications end,
      show_on_strip=case when p_patch?'show_on_strip' then (p_patch->>'show_on_strip')::boolean else x.show_on_strip end,
      show_on_home=case when p_patch?'show_on_home' then (p_patch->>'show_on_home')::boolean else x.show_on_home end,
      sponsored_capacity=case when p_patch?'sponsored_capacity' then (p_patch->>'sponsored_capacity')::integer else x.sponsored_capacity end,
      admin_limit=case when p_patch?'admin_limit' then (p_patch->>'admin_limit')::integer else x.admin_limit end,
      display_order=case when p_patch?'display_order' then (p_patch->>'display_order')::integer else x.display_order end,
      programme_starts_at=case when p_patch?'programme_starts_at' then (p_patch->>'programme_starts_at')::timestamptz else x.programme_starts_at end,
      programme_ends_at=case when p_patch?'programme_ends_at' then (p_patch->>'programme_ends_at')::timestamptz else x.programme_ends_at end,
      revision=x.revision+1,updated_at=statement_timestamp()
    where x.id=o.id returning * into o;
  exception when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation
    or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
    raise exception 'organisation details are invalid' using errcode='22023',detail='organisation_invalid';
  end;
  perform internal.record_organisation_event(o.id,actor,'organisation_updated',o.id,p_reason);
  return jsonb_build_object('id',o.id,'slug',o.slug,'revision',o.revision);
end;
$function$;
alter function internal.update_organisation(uuid,integer,jsonb,text) owner to postgres;
revoke all on function internal.update_organisation(uuid,integer,jsonb,text) from public;
grant execute on function internal.update_organisation(uuid,integer,jsonb,text) to authenticated;

-- ------------------------------------------------------------ API commands

create or replace function api.join_organisation_by_invite(p_token_hash text, p_consent boolean,
  p_member_reference text default null)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.join_organisation_by_invite(p_token_hash,p_consent,p_member_reference);
$function$;
alter function api.join_organisation_by_invite(text,boolean,text) owner to postgres;
revoke all on function api.join_organisation_by_invite(text,boolean,text) from public;
grant execute on function api.join_organisation_by_invite(text,boolean,text) to authenticated;

create or replace function api.leave_organisation(p_affiliation uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.leave_organisation(p_affiliation);
$function$;
alter function api.leave_organisation(uuid) owner to postgres;
revoke all on function api.leave_organisation(uuid) from public;
grant execute on function api.leave_organisation(uuid) to authenticated;

create or replace function api.get_organisation_report(p_org uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.get_organisation_report(p_org);
$function$;
alter function api.get_organisation_report(uuid) owner to postgres;
revoke all on function api.get_organisation_report(uuid) from public;
grant execute on function api.get_organisation_report(uuid) to authenticated;

create or replace function api.issue_organisation_invoice(p_org uuid, p_places integer, p_term_days integer, p_purchase_order text, p_reason text, p_request_id uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.issue_organisation_invoice(p_org,p_places,p_term_days,p_purchase_order,p_reason,p_request_id);
$function$;
alter function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) owner to postgres;
revoke all on function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) from public;
grant execute on function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) to authenticated;

create or replace function api.mark_organisation_invoice_paid(p_invoice uuid, p_bank_reference text, p_cleared_on text, p_reason text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.mark_organisation_invoice_paid(p_invoice,p_bank_reference,p_cleared_on,p_reason);
$function$;
alter function api.mark_organisation_invoice_paid(uuid,text,text,text) owner to postgres;
revoke all on function api.mark_organisation_invoice_paid(uuid,text,text,text) from public;
grant execute on function api.mark_organisation_invoice_paid(uuid,text,text,text) to authenticated;

create or replace function api.register_institution(p_name text, p_type text, p_website text, p_official_email text, p_letter_digest text, p_letter_mime text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.register_institution(p_name,p_type,p_website,p_official_email,p_letter_digest,p_letter_mime);
$function$;
alter function api.register_institution(text,text,text,text,text,text) owner to postgres;
revoke all on function api.register_institution(text,text,text,text,text,text) from public;
grant execute on function api.register_institution(text,text,text,text,text,text) to authenticated;

create or replace function api.get_staff_organisation_registrations()
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.get_staff_organisation_registrations();
$function$;
alter function api.get_staff_organisation_registrations() owner to postgres;
revoke all on function api.get_staff_organisation_registrations() from public;
grant execute on function api.get_staff_organisation_registrations() to authenticated;

create or replace function api.decide_organisation_registration(p_registration uuid, p_decision text, p_reason text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.decide_organisation_registration(p_registration,p_decision,p_reason);
$function$;
alter function api.decide_organisation_registration(uuid,text,text) owner to postgres;
revoke all on function api.decide_organisation_registration(uuid,text,text) from public;
grant execute on function api.decide_organisation_registration(uuid,text,text) to authenticated;

create or replace function api.authorize_registration_letter(p_registration uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.authorize_registration_letter(p_registration);
$function$;
alter function api.authorize_registration_letter(uuid) owner to postgres;
revoke all on function api.authorize_registration_letter(uuid) from public;
grant execute on function api.authorize_registration_letter(uuid) to authenticated;

create or replace function api.registration_letter_object(p_registration uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.registration_letter_object(p_registration);
$function$;
alter function api.registration_letter_object(uuid) owner to postgres;
revoke all on function api.registration_letter_object(uuid) from public;
grant execute on function api.registration_letter_object(uuid) to service_role;

commit;
