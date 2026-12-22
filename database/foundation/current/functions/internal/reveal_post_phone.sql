-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.reveal_post_phone(p_post_id uuid, p_channel text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare number text;
begin
  if p_channel is null or p_channel not in ('call','whatsapp') then
    raise exception 'invalid channel' using errcode='22023';
  end if;
  select case when d.contacts->'custom' ? p_channel
    then internal.business_contact_number(d.data,d.contacts,p_channel)
    else f.phone end into number
  from private.public_eligible_posts eligible
    join private.posts p on p.id=eligible.id
    join private.verification_phone_proofs f on f.owner_id=p.owner_id and f.revoked_at is null
    left join private.post_presentations d on d.post_id=p.id
    left join private.post_contacts c on c.post_id=p.id
  where p.id=p_post_id and case when p.kind='business'
    then internal.business_contact_number(d.data,d.contacts,p_channel) is not null
    else p_channel=any(c.channels) end;
  return number;
end;
$function$;
alter function internal.reveal_post_phone(uuid,text) owner to postgres;
revoke all on function internal.reveal_post_phone(uuid,text) from public;
grant execute on function internal.reveal_post_phone(uuid,text) to service_role;
