-- Expect four true values before applying and four false afterwards. Stop on mixed results.
select helper, has_function_privilege('authenticated', helper, 'execute') as can_execute
from unnest(array[
  'internal.entitlement_usable(text,timestamptz,timestamptz)'::regprocedure,
  'internal.organisation_actor(uuid)'::regprocedure,
  'internal.price_draft_actor()'::regprocedure,
  'internal.staff_actor(text)'::regprocedure
]) as f(helper);
