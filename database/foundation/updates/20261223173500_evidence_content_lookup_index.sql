-- Index for the "same photo on another account" search of the identity check.
--
-- internal.assess_identity_upload runs for every selfie sent to the identity
-- check and looks for the same photo on another account:
--   a.content_sha256 in (document, selfie) and a.state in ('clean','uploaded')
-- private.evidence_artifacts has no index on content_sha256, so each call
-- reads the whole table, and gets slower with every member who verifies. The
-- new index holds only the rows that search can match (stored photos, not
-- unfinished or deleted ones).
--
-- Plain create index, not concurrently: updates run in one transaction and
-- the table is small today. The build takes a share lock, which blocks writes
-- to this table (not reads) until the commit; apply it at a quiet time. No
-- function, grant or API command changes and no answer changes, so this
-- update can be applied before or after any website release.
--
-- The precondition refuses (55000) when a column is missing, when an index of
-- this name has another definition or is invalid, or when another index
-- already serves the search. A repeated run changes nothing.
-- Read-only preflight: ../preflight/20261223173500_evidence_content_lookup_index.check.sql.
-- Rollback: ../rollback/20261223173500_evidence_content_lookup_index.down.sql.
begin;
-- Never wait more than 5 seconds for a table lock.
set local lock_timeout='5s';

do $$
declare
  wanted constant text := 'CREATE INDEX evidence_artifacts_content_sha256_idx ON private.evidence_artifacts USING btree (content_sha256) WHERE (state = ANY (ARRAY[''clean''::text, ''uploaded''::text]))';
  rel constant regclass := to_regclass('private.evidence_artifacts');
  named constant regclass := to_regclass('private.evidence_artifacts_content_sha256_idx');
  other text;
begin
  if (select count(*) from pg_catalog.pg_attribute a where a.attrelid=rel
      and a.attname in('content_sha256','state') and not a.attisdropped)<>2 then
    raise exception 'evidence content index: private.evidence_artifacts(content_sha256, state) is missing' using errcode='55000'; end if;
  if named is not null and pg_catalog.pg_get_indexdef(named) is distinct from wanted then
    raise exception 'evidence content index: evidence_artifacts_content_sha256_idx exists with another definition' using errcode='55000'; end if;
  if exists(select 1 from pg_catalog.pg_index i where i.indexrelid=named and not i.indisvalid) then
    raise exception 'evidence content index: evidence_artifacts_content_sha256_idx is invalid; drop it first' using errcode='55000'; end if;
  select i.indexrelid::regclass::text into other from pg_catalog.pg_index i
    join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
    where i.indrelid=rel and a.attname='content_sha256' and i.indexrelid is distinct from named limit 1;
  if other is not null then
    raise exception 'evidence content index: content_sha256 is already indexed by %',other using errcode='55000'; end if;
end$$;

create index if not exists evidence_artifacts_content_sha256_idx on private.evidence_artifacts (content_sha256)
  where state in ('clean','uploaded');

commit;
