-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create view private.current_account_companies with (security_invoker=true) as
 SELECT a.owner_id,
    a.registration_number,
    a.check_id,
    a.business_id,
    a.registered_name,
    a.accepted_role,
    a.position_title,
    a.decided_at,
    a.expires_at,
    r.registered_office
   FROM private.account_companies a
     LEFT JOIN private.frontend_cipc_reviews r ON r.check_id = a.check_id
  WHERE a.expires_at > statement_timestamp() AND internal.frontend_business_identity_reviewed(a.owner_id) AND (EXISTS ( SELECT 1
           FROM private.current_account_access u
          WHERE u.id = a.owner_id));
alter view private.current_account_companies owner to postgres;
revoke all on private.current_account_companies from public;
