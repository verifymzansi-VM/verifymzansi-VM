-- Read-only preflight for updates/20261203200027_sponsors_and_institutions.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied" with every count 0
-- (the live website's strict readers then never see the new fields).
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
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
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from bodies
)
select 'summary' as kind,
  'sponsors and institutions: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; organisations: ' || (select count(*) from private.organisations)
    || ', affiliations: ' || (select count(*) from private.organisation_affiliations)
    || ', applications: ' || (select count(*) from private.organisation_applications)
    || ', invitations: ' || (select count(*) from private.organisation_invites) as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
