-- Only owner-executed code calls these helpers. Preserve all API grants.
begin;
set local lock_timeout = '5s';
revoke execute on function
  internal.entitlement_usable(text,timestamptz,timestamptz),
  internal.organisation_actor(uuid),
  internal.price_draft_actor(),
  internal.staff_actor(text)
from authenticated;
commit;
