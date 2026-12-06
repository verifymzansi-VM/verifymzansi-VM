-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.list_my_post_social_share_choices()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.consent_actor(); terms_version text; terms_hash text; items jsonb;
begin
  select c.version, v.document_hash into terms_version, terms_hash
    from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
    where c.singleton;
  select coalesce(jsonb_agg(jsonb_build_object('post_id', l.post_id, 'granted', l.granted,
      'recorded_at', l.recorded_at) order by l.post_id), '[]'::jsonb)
    into items
    from (select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e join private.posts p on p.id = e.post_id
      where e.account_id = actor and p.owner_id = actor and p.edit_of is null
      order by e.post_id, e.recorded_at desc, e.id desc) l;
  return jsonb_build_object(
    'available', coalesce(terms_version = any(internal.social_share_terms_versions()), false),
    'terms_accepted', exists(select 1 from private.posting_terms_acceptances a
      where a.owner_id = actor and a.version = terms_version and a.document_hash = terms_hash),
    'items', items);
end;
$function$;
alter function internal.list_my_post_social_share_choices() owner to postgres;
revoke all on function internal.list_my_post_social_share_choices() from public;
grant execute on function internal.list_my_post_social_share_choices() to authenticated;
