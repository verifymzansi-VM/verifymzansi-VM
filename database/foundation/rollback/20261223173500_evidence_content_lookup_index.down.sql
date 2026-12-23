-- Rollback for updates/20261223173500_evidence_content_lookup_index.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so. It drops the one index the update created and nothing
-- else; the search gives the same answers without it, only slower. It refuses
-- (55000) when the index of that name has another definition. The drop takes
-- an access exclusive lock on the table until the commit; the 5-second lock
-- timeout makes it fail rather than queue. Running it again, or before the
-- update was applied, changes nothing.
begin;
set local lock_timeout='5s';

do $$
declare named constant regclass := to_regclass('private.evidence_artifacts_content_sha256_idx');
begin
  if named is not null and pg_catalog.pg_get_indexdef(named) is distinct from
    'CREATE INDEX evidence_artifacts_content_sha256_idx ON private.evidence_artifacts USING btree (content_sha256) WHERE (state = ANY (ARRAY[''clean''::text, ''uploaded''::text]))' then
    raise exception 'evidence content index rollback: evidence_artifacts_content_sha256_idx has another definition' using errcode='55000'; end if;
end$$;

drop index if exists private.evidence_artifacts_content_sha256_idx;

commit;
