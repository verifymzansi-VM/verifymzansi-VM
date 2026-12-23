-- Read-only preflight for updates/20261223173500_evidence_content_lookup_index.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: it is one query, and the
-- first statement makes the transaction read only. The result has one
-- "summary" row (applied or not, and the size of the table the build reads
-- while writes to it wait), then one row per problem. Apply the update only
-- when the summary is the only row.
do $$begin
  set transaction read only;
end$$;
with x as (
  select to_regclass('private.evidence_artifacts') as rel,
    to_regclass('private.evidence_artifacts_content_sha256_idx') as named,
    'CREATE INDEX evidence_artifacts_content_sha256_idx ON private.evidence_artifacts USING btree (content_sha256) WHERE (state = ANY (ARRAY[''clean''::text, ''uploaded''::text]))' as wanted
),
problems as (
  select 'private.evidence_artifacts(content_sha256, state) is missing' as detail from x
    where (select count(*) from pg_catalog.pg_attribute a where a.attrelid=x.rel
      and a.attname in('content_sha256','state') and not a.attisdropped)<>2
  union all
  select 'evidence_artifacts_content_sha256_idx exists with another definition' from x
    where named is not null and pg_catalog.pg_get_indexdef(named) is distinct from wanted
  union all
  select 'evidence_artifacts_content_sha256_idx is invalid; drop it before applying the update' from x
    join pg_catalog.pg_index i on i.indexrelid=x.named where not i.indisvalid
  union all
  select format('content_sha256 is already indexed by %s; do not apply the update',i.indexrelid::regclass) from x
    join pg_catalog.pg_index i on i.indrelid=x.rel
    join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
    where a.attname='content_sha256' and i.indexrelid is distinct from x.named
)
select 'summary' as kind,
  'evidence content index: '
    || case when exists(select 1 from x join pg_catalog.pg_index i on i.indexrelid=x.named
         where i.indisvalid and pg_catalog.pg_get_indexdef(x.named)=x.wanted)
       then 'already applied' else 'not applied (can be applied before or after the website release)' end
    || '; table size: ' || pg_catalog.pg_size_pretty(pg_catalog.pg_table_size((select rel from x))) as detail
union all
select 'problem', detail from problems;
