-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create view private.frontend_current_cipc_stickers with (security_invoker=true) as
 SELECT x.id,
    x.business_id,
    x.owner_id,
    x.kind,
    x.registration_number,
    a.registered_name,
    a.accepted_role,
    a.position_title,
    a.registered_office,
    x.display_full_office,
    x.decided_at,
    a.expires_at,
    x.linked_business_id
   FROM private.frontend_cipc_latest_result x
     JOIN private.current_account_companies a ON a.owner_id = x.owner_id AND a.registration_number = x.registration_number
  WHERE x.status = 'approved'::text AND (x.kind = 'cipc_link'::text OR x.expires_at > statement_timestamp());
alter view private.frontend_current_cipc_stickers owner to postgres;
revoke all on private.frontend_current_cipc_stickers from public;
