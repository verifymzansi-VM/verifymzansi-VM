begin;
set local lock_timeout = '5s';
grant execute on function
  internal.entitlement_usable(text,timestamptz,timestamptz),
  internal.organisation_actor(uuid),
  internal.price_draft_actor(),
  internal.staff_actor(text)
to authenticated;
commit;
