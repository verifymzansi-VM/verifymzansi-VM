-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.my_partner_code_box()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();
begin
  return jsonb_build_object('open',
    exists(select 1 from auth.users u where u.id=actor and u.created_at>statement_timestamp()-interval '7 days')
    and not exists(select 1 from private.payments x where x.owner_id=actor and x.completed_at is not null)
    and not exists(select 1 from private.account_acquisitions a where a.account_id=actor and a.partner_id is not null));
end;
$function$;
alter function internal.my_partner_code_box() owner to postgres;
revoke all on function internal.my_partner_code_box() from public;
grant execute on function internal.my_partner_code_box() to authenticated;
