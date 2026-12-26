-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. A post must be the
  -- owner's business post in the approved city, and so must the post it edits.
  -- Company posts get no key here.
  select coalesce(internal.current_verified_identity(p_owner),(
    select r.route_key from private.posting_route_permissions r
    where r.owner_id=p_owner and internal.posting_route_mode(r.route) in ('existing_only','on')
      and r.ended_at is null and r.stopped_at is null and r.paused_at is null
      and r.granted_at<=clock_timestamp() and r.expires_at>clock_timestamp()
      and exists(select 1 from private.current_account_access a where a.id=p_owner)
      and exists(select 1 from private.verification_phone_proofs h where h.owner_id=p_owner and h.revoked_at is null
        and h.phone=r.phone)
      and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)
      and (r.route='shop_visit' or exists(select 1 from auth.users u where u.id=p_owner
        and u.email_confirmed_at is not null and lower(u.email)=r.sign_in_email))
      and (p_post is null or (r.route='shop_visit' and exists(select 1 from private.posts p
        left join private.posts o on o.id=p.edit_of
        where p.id=p_post and p.owner_id=p_owner and p.kind='business' and p.city_id=r.city_id
          and (p.edit_of is null or (o.owner_id=p_owner and o.kind='business' and o.city_id=r.city_id)))))));
$function$;
alter function internal.posting_permission_key(uuid,uuid) owner to postgres;
revoke all on function internal.posting_permission_key(uuid,uuid) from public;
