# VerifyMzansi audit tools

The policy source is `scripts/lib/check-registry.ts`. `safety:review`,
`safety:ci-review`, `safety:release`, `payments:audit` and `kyc:audit` use it.
`audit:inventory` writes a plan with commands, scopes, exclusions,
prerequisites, tests and evidence locations. CI partitions select registry IDs
with `--checks=`. Within one audit a check runs once; full unit execution
subsumes domain unit lanes.

Reports use schema version 2 and preserve `verdict`, timestamps, results/steps,
failedSteps, softFailedSteps and the existing artifact directories. Each run has
a unique ID, commit, working-tree snapshot, selected IDs, target description,
tool versions, skips, warnings and redacted log locations. Timestamped reports
are preserved alongside latest JSON/Markdown/blocker files. `stepsExecuted`
counts attempted subprocesses, including warnings, failures and timeouts. Each
in-progress run also writes `progress.json` with pending checks and an
INCOMPLETE assessment, so an interruption cannot leave a success claim.

## Interpretation

- PASS: the selected executable check completed successfully.
- FAIL: a required executable check found a defect.
- WARN: an approved advisory failure or a visible command warning.
- SKIPPED: explicit omission or fail-fast remainder; reason recorded.
- UNAVAILABLE: missing executable/configuration/evidence or child exit 2.
- TIMED_OUT: the process tree exceeded its bounded execution time.
- DRY_RUN: a plan; zero executed checks, zero verified controls.

Required missing/skipped/timed-out checks produce INCOMPLETE and nonzero exit.
FAIL takes precedence when both a defect and incomplete checks exist. A scoped
`--checks=` run attests only those checks and cannot establish release
readiness. `--local-only` keeps omitted external requirements visible.
`--skip-optional` cannot omit payment, KYC, contract, browser or isolated
database requirements. `--fail-fast`, `--dry-run`, `--help` and bounded
`--timeout-ms=` are also supported; unsupported flags fail with a report.
Credentials are never written into reports.

## Quality baseline

The license check records Remotion 4.0.529 separately in
`scripts/license-reviews/remotion.json`. The owner confirmed a one-person
company on 3 October 2026, and the installed
[Remotion terms](https://www.remotion.dev/license) permit its marketing
video/image rendering use under the free license. The exception requires the
recorded eligibility, exact reviewed package names and version, and an unchanged
license-text hash. Sentry CLI 2.58.6 has a separate package/use-specific review
in `scripts/license-reviews/sentry-cli.json`: its FSL terms permit this internal
build/source-map use. Exact package names, versions and installed terms are
verified; competing use, changed terms and other FSL packages remain blocked.

`braces@3.0.3` uses the reviewed depth-guard backport in `patches/`, pinned to
[upstream proposal 72](https://github.com/micromatch/braces/pull/72) and its
immutable commit. The audit preserves the raw registry advisory and reports WARN
only after verifying patch registration, provenance, installed source hashes and
depth rejection for every discovered installed copy. Missing, modified or
additional unpatched copies keep the finding blocking. Other advisories,
inconsistent counts and network failures cannot use this mitigation.

Security defects are never baselined. Existing duplication is recorded in
`scripts/audit-baselines/duplication.json`, including fragment/file-pair hashes
and budgets. A fresh scan must cover src, scripts and workers. Empty/malformed
reports, nonfinite totals, missing roots, new fragments and budget regressions
block both local and CI gates. The budget is a ratchet: recorded fragments that
no longer exist, or clone and line budgets above the scan, also fail until the
baseline is lowered. Baseline updates require review of exact debt; environment
variables cannot increase the budget. Lint/Knip failures remain visible until a
precise non-security baseline or correction is reviewed.

The former Supabase security advisor check (`supabase:advisor:security`, check
`security-advisor`) reviewed controls of the retired source schema and was
retired with it. The live foundation schema is rebuilt and compared with its
recorded fingerprint (including grants and row level security) by
`foundation-replay`, which also checks access-policy invariants (row level
security on every table, no PUBLIC execute, no SECURITY DEFINER in `api`, a
fixed `search_path` on every function, browser-role execute on `internal`
functions only behind an `api` function, no functions in `private`), and its
access rules are exercised by the native suite (`foundation-native`). A check of
the hosted project's own security settings is not part of the release gate any
more.

License reports fail closed on JSON/shape errors, unknown expressions and
restricted license terms. The existing FFmpeg 0.12.9 exception requires the
vendored notice and corresponding-source URL. Unknown/custom Remotion licenses
and FSL packages require policy review; they are not silently approved.
Networkless dependency checks exit 2 even with the legacy opt-out enabled.
Secret scans stream text files, enumerate NUL-delimited Git filenames and fail
on unreadable paths. Binary exclusions and inline fixture exceptions remain
limited evidence rather than proof of no secrets anywhere on disk.
Next-generated directory links under `.next/node_modules` or
`.next/dev/node_modules` are separately counted exclusions only when their
resolved target stays inside this checkout's installed `node_modules`. Regular
generated files remain scanned; broken links and unexpected targets fail.

The source-only typecheck uses `src/typecheck-env.d.ts` for stable framework
types and excludes generated `next-env.d.ts`, which imports mutable development
route declarations even when `.next` is excluded. The isolated production build
still verifies the actual generated route types.

## Verification boundaries

The November public-page repair pins `glob` 14.0.2 and `minimatch` 11.0.1 for
[GHSA-3g3m-2fjr-6pw4](https://github.com/isaacs/node-glob/security/advisories/GHSA-3g3m-2fjr-6pw4)
and
[GHSA-g3hv-75wg-m249](https://github.com/isaacs/minimatch/security/advisories/GHSA-g3hv-75wg-m249).
On 1 December 2026 `minimatch` moved to 11.0.8 (GHSA-c859-jr93-m5j4,
GHSA-cf2h-pxjq-68xw); the patch was regenerated against 11.0.8 with the same
compatibility exports (11.0.8 also has a `module` field, which now points at the
same ESM compatibility entry). The minimatch patch adds legacy callable CommonJS
and default ESM exports for the existing lint/OpenAPI consumers; it does not
replace or modify the fixed upstream matching algorithm. Named exports remain
available. Tooling tests check both interfaces, glob's synchronous/asynchronous
APIs, and the lockfile's patch fingerprint. The existing linter, generated API
declarations and security rules remain in place. The seven-day release-age guard
remains enabled, with exact security-release exceptions documented in `.npmrc`.
No advisory is suppressed by this compatibility patch.

Upgrading wrangler: `pnpm cloudflare:staging:isolation` resolves the staging
Worker settings with wrangler's own reader and fails on any wrangler warning
about the staging environment. A new warning after an upgrade fails CI on
purpose; read it, then fix the staging settings or allow that exact message in
`scripts/check-staging-isolation.mjs` with a reason (docs/RUNBOOK.md, "Staging
copy").

The PGlite lanes, `test:db:isolated` and the static migration checks covered
only the retired `supabase/migrations` schema and were retired with it.
Production's schema is rebuilt and checked by `foundation-replay`,
`foundation-sql-lint` and `foundation-native`.

The release gate's `browser` check runs `test:e2e:foundation`: the browser tests
of the restored website (`e2e/foundation/`) in Chromium and mobile Chrome
against the private local foundation test copy, a throwaway Supabase stack on
the local Docker built only from `database/foundation/`. It needs Docker and the
Supabase CLI; delete the copy afterwards with `pnpm foundation:e2e:down`. The
same suite is the required pull request check `e2e-foundation`. The retired stub
browser suite (`test:browser:isolated`, its synthetic KYC scenarios and the
`e2e-full-matrix` CI job) was removed on 2026-11-11. WebKit/mobile-safari remain
quarantined and are not inferred covered. The active checkout's `.next`
directory is not built by this audit runner.

Lighthouse and k6 remain advisory and cannot replace security or functional
gates. CodeQL is opt-in through `ENABLE_CODEQL`; a skipped workflow is no
analysis. Read-only deployment observations need credentials and say nothing
about a genuine signed Ozow delivery. No audit performs a payment, production
migration, customer document submission, deployment or remote configuration
change.

`pnpm backend:verify:live` compares the approved foundation connection with both
production Wrangler variable sets and every traffic-serving
app/payment/retention Worker version. It also verifies a public terms read, the
service-role API contract, hidden schemas, live deep readiness and the project
referenced in the served HTML. It writes a redacted report to
`tmp/backend-alignment/latest.json` and exits nonzero for mismatches or
unavailable checks. Cloudflare secret values are never readable: binding
names/types do not prove their equality. This check does not attest
authenticated workflows, lazy-loaded browser bundles, cleanup adapter
compatibility or provider delivery. Run it after a cutover as well as when
diagnosing migration drift; the deploy workflow includes it in the post-deploy
readiness step.

The alignment check also sends a read-only rate-limit probe with the local
`RATE_LIMITER_API_KEY`. A refusal identifies a local/deployed pairing problem;
it cannot establish the value stored on the remote app Worker.

The Cloudflare build calls `sanitize:cloudflare-env` after OpenNext generation
and before strict scanning. OpenNext reads `.env*` files into its generated
fallback module; the sanitizer retains only public settings and removes private
server configuration. Supply server settings through Worker runtime bindings.
The Wrangler build hook also sanitizes and strictly scans cached artifacts
before reusing them; missing or malformed fallback exports block reuse.
`cloudflare-adapter` validates local configuration without writes;
`cloudflare-build` remains required incomplete until an isolated Worker build
and binding integration have been verified. Do not infer this from the ordinary
Next.js browser build.
