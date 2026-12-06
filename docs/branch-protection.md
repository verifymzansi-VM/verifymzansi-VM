# Branch protection and deployment checks

The repository's default branch is `main`. **Merging into `main` releases to
production**: CI runs on the merge commit and `.github/workflows/deploy.yml`
deploys once that CI run succeeds. Changes therefore reach `main` only through a
pull request whose required checks pass.

## What is enforced

| Date       | State                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-10-02 | Ruleset "Protect main" (id 24360296) blocks deleting `main` and force pushes. Pull requests and status checks are **not** required.                                                                                                                                                                                                               |
| 2026-11-07 | Reviewed ruleset file `.github/rulesets/protect-main.json` prepared. It adds "require a pull request" and the required checks below. Not enforced until the owner applies it.                                                                                                                                                                     |
| 2026-11-10 | Ruleset file adds `Visual regression (chosen frontend)` and `foundation-native` to the required checks. Not enforced until the owner applies it.                                                                                                                                                                                                  |
| 2026-11-11 | The owner has applied the reviewed file: `pnpm check:branch-ruleset -- --live` reports that the live ruleset matches it, so pull requests and the required checks below are enforced.                                                                                                                                                             |
| 2026-11-11 | CI clean-up: removed the checks of deleted jobs (`Foundation Worker runtime`, `db-rls`, `payment-kyc-regressions`, `e2e-smoke (chromium)`, `e2e-smoke (mobile-chrome)`, `launch-flows-bundle`), each just before the pull request that deleted its job merged.                                                                                    |
| 2026-11-11 | Added `Workflow lint (actionlint)` and `Browser test build` after both jobs had run on `main`.                                                                                                                                                                                                                                                    |
| 2026-11-11 | Ruleset file adds `e2e-foundation` (it had passed on 11 consecutive `main` runs). Not enforced until the owner applies it, after the release-gate change is on `main`.                                                                                                                                                                            |
| 2026-11-11 | Stub browser suite retired (owner decision): the ruleset file removes `e2e-full-matrix (chromium)`, `e2e-full-matrix (firefox)`, `e2e-full-matrix (mobile-chrome)` and `Browser test build`; `e2e-foundation` stays required. The owner edits the live ruleset just before that pull request merges (see "Switching the required browser check"). |
| 2026-12-02 | Ruleset file drops `foundation-native`: the old-baseline native suite and its workflow are retired; the database behaviour suites behind `foundation-sql-lint` are the proof. Not enforced until the owner applies it to the live ruleset.                                                                                                        |

Update this table when GitHub's enforced ruleset changes. Verify at any time,
read-only:

```bash
pnpm check:branch-ruleset -- --live
```

It passes only when the live ruleset matches the reviewed file.

## The reviewed ruleset

Source of truth: `.github/rulesets/protect-main.json`. A unit test
(`scripts/branch-ruleset.test.mjs`, part of `pnpm test:tooling`) fails when a
required check names a job that is renamed, removed or made push-only, because
such a check would block every pull request.

- **Target:** the default branch, `active`, **no bypass actors**, so nobody,
  including an administrator or an agent using an administrator's token, can
  push to `main` directly.
- **Pull request required,** with **0 required approvals**: pull requests are
  opened and merged from the same account, and GitHub does not let an author
  approve their own pull request. A pull request merges only when its required
  checks pass and its independent review has no open blocker. The owner merges
  it, or the coordinator (the one agent session the owner designates) does under
  the owner's standing approval, given in writing and withdrawable at any time.
  That approval does not cover a pull request with a pending database update,
  which merges only after the owner approved the update (and, for an apply-first
  update, after it is applied in production), nor a frontend change, which still
  needs the owner's sign-off (`AGENTS.md`). Merge methods: squash or merge
  commit.
- **No force pushes, no deletion** of `main`.
- **Required checks** (GitHub Actions only, `integration_id` 15368):
  - `foundation-replay`: rebuilds the production database schema from
    `database/foundation/` and compares its fingerprint, the readable
    `database/foundation/current/` snapshot and the API manifests and types
    (`database/foundation/README.md`). It also checks access-policy invariants
    on the rebuilt schema: row level security on every table, no PUBLIC execute,
    no SECURITY DEFINER in `api`, a fixed `search_path` on every function,
    `anon`/`authenticated` execute on an `internal` function only when an `api`
    function reaches it (reviewed exceptions listed), and no functions in
    `private` (`scripts/lib/foundation-replay.mjs`). It is also the one place
    that checks the repository's bookkeeping: the limits register
    (`scripts/check-limits-register.mjs`), the update register and API removals
    against the base commit (`scripts/check-foundation-update-order.mjs`), and
    that a replay through `productionCheck.matchedThroughUpdate` still rebuilds
    the production capture in `fingerprint.json`. The tooling tests check only
    the rules of these checkers, on made-up data.
  - `foundation-sql-lint`: the aggregate of the database lint and behaviour jobs
    in `ci.yml`, all in throwaway local Postgres 17 containers on the rebuilt
    schema. `Database checks: changed files` decides whether a pull request
    touches their inputs; `Database lint (plpgsql_check)` runs plpgsql_check
    over every PL/pgSQL function and compares the result with
    `database/foundation/lint-baseline.json`; `Database behaviour (1/2)` and
    `Database behaviour (2/2)` each run half of the behaviour suites
    (`db:foundation:lifecycle-test --shard`). `foundation-sql-lint` passes only
    when the lint and both halves passed. The behaviour suites are the proof of
    the database (the retired native suite on the October prototype fixture no
    longer runs). When a pull request touches none of the inputs (listed in
    `ci.yml`; a tooling test keeps the list covering every file their scripts
    import or read) the lint and behaviour jobs are skipped without starting
    Postgres and `foundation-sql-lint` ends green. On `main` they always run in
    full.
  - `lint-type-security`: lint, typecheck, OpenAPI/import checks, secrets,
    dependencies and licences.
  - `knip`: dead code and dependencies.
  - `Duplication budget` (job `jscpd-advisory`; the historical ID does not make
    it advisory).
  - `Secret scan (Gitleaks)`, `Semgrep static analysis` (new findings only),
    `Dependency vulnerabilities (OSV-Scanner)`, and CodeQL's
    `Analyze (javascript-typescript)`.
  - `Workflow lint (actionlint)`: checks the workflow files themselves.
  - `unit-api-contract`: every unit test once (the coverage run plus the few
    DOM-heavy suites it leaves out) and contracts.
  - `audit-tooling-platforms (ubuntu-latest)` and
    `audit-tooling-platforms (windows-latest)`: the tooling tests
    (`pnpm test:tooling`) on Linux and Windows.
  - `build-route-verify`: builds the Worker, starts it in workerd, checks its
    size and routes (including the payment and KYC callbacks, verification start
    and pricing in the route manifest), and keeps the runtime proof (artifact
    `foundation-worker-runtime`). `bundle-analysis`.
  - `e2e-foundation` (workflow "E2E foundation"): the browser tests of the
    restored website against the private local foundation test copy
    (`e2e/foundation/`, `playwright.foundation.config.ts`), in chromium and
    mobile-chrome. Desktop chromium runs every spec, as two shards; the phone
    projects run every spec except `DESKTOP_ONLY_SPECS` in the config: flows
    with no phone-only step, the specs that open no browser and desktop-only
    specs, which run once, in chromium. A new spec runs on every project by
    default. A tooling test (`scripts/e2e-project-specs.test.mjs`) fails when a
    spec runs on no project, or a browser-free spec on more than one. Only the
    aggregate job is required: it passes only when every per-project job,
    `e2e-foundation (chromium-1-of-2)`, `e2e-foundation (chromium-2-of-2)` and
    `e2e-foundation (mobile-chrome)`, passed. It replaced the retired stub
    suite's `e2e-full-matrix` and its `Browser test build` on 2026-11-11. The
    phone specs in iPhone Safari (WebKit) run as
    `e2e-foundation (mobile-safari, advisory)` in their own workflow
    (`e2e-webkit.yml`): that check is advisory, not required, and not part of
    the aggregate.
  - `Visual regression (chosen frontend)`: compares the main public screens with
    the approved pictures of the chosen frontend, served from the private local
    foundation test copy, with the browser in the pinned Playwright image
    (`scripts/foundation-visual.mjs`).
- **"Require branches to be up to date" is off.** Turning it on would force a
  rebase and a fresh CI run (about 48 minutes) after every merge. It is safe to
  leave off because the deploy also requires a successful CI run on the merge
  commit itself: if two green pull requests conflict in behaviour, `main`'s CI
  fails and nothing is deployed.

A newer push to a pull request cancels that pull request's older CI run; a run
on `main` is never cancelled, so every release commit gets a complete result.
Every job has a time limit of about one and a half times its usual longest run.

Every CI job that runs on a pull request is required, except
`Workflow security audit (zizmor, advisory)` (advisory, `continue-on-error`) and
the `(draft, not run)` names that `foundation-sql-lint` and `e2e-foundation`
report under on a draft (see "Draft pull requests"), which must never be
required, and the parts that an aggregate required check already covers: the e2e
browser lanes under `e2e-foundation`, and `Database checks: changed files`,
`Database lint (plpgsql_check)` and `Database behaviour (1/2)`/`(2/2)` under
`foundation-sql-lint`. The Lighthouse audit is an advisory step inside
`bundle-analysis`. This keeps `main` deployable: the deploy needs the whole CI
run on `main` to succeed. `perf-baseline` and `k6-advisory` run only after a
push to `main` and cannot be required on pull requests; when no staging address
(`STAGING_APP_URL`) is configured they show as skipped, not as a success
(`Staging address configured` decides this in a job-level condition). Later
slices add their jobs here and to the ruleset file (foundation browser tests,
frontend ledger).

**Release gate.** On `main`, CI calls the workflow "E2E foundation" (job
`Release gate (e2e foundation)`) and runs the database behaviour suites itself,
so the deploy, which needs the whole `main` CI run to succeed, waits for both.
The browser workflow is not called on pull requests, where it runs on its own
and reports `e2e-foundation`. The caller job has a concurrency group per commit
and is never cancelled, so a later merge cannot cancel an earlier commit's gate.
A failed `main` or scheduled run of any workflow opens or updates one GitHub
issue (workflow "Failure alert").

## Draft pull requests

To save Actions capacity, the two slowest lanes, `foundation-sql-lint` and
`e2e-foundation`, do not run their work while a pull request is a draft. GitHub
counts a skipped or green job as a passed required check, and a result recorded
on the draft would still count after "Ready for review" until the new run
reports (for `e2e-foundation`, whose job is created only after both browser
projects finish, about 20 minutes). So on a draft these jobs report under
another name, ending in `(draft, not run)`, which is never required: the
required checks show as waiting, and a draft cannot merge anyway.

- **Ready for review** (`ready_for_review` is a trigger of `ci.yml` and
  `e2e-foundation.yml`) starts a new run on the head commit, which reports the
  required names. In that run `e2e-foundation` always runs in full;
  `foundation-sql-lint` runs in full, or ends green under its required name when
  the pull request touches none of their inputs, exactly as for a pull request
  opened ready for review. So a pull request can merge only on results from a
  non-draft run on its head; re-running a draft-time run reports the draft names
  again and changes nothing.
- **Label `run-full-ci`** makes a draft behave like a ready pull request: the
  two jobs report their required names, `e2e-foundation` runs in full, and
  `foundation-sql-lint` still ends green when no input changed. The label is
  read from the event that starts a run, so after adding it push a commit (or
  close and reopen the pull request).
- Pull requests opened ready for review, pushes to `main`, the nightly and
  manual runs are unchanged. Tooling tests (`scripts/branch-ruleset.test.mjs`)
  check the draft names, the shared draft condition and the triggers.

## Switching the required browser check

The pull request that retires the stub browser suite deletes the CI jobs
`e2e-full-matrix` and `build-e2e`. A required check whose job no longer exists
never reports, so it would block every pull request. Just before merging that
pull request, the owner edits the live ruleset in GitHub: Settings → Rules →
Rulesets → "Protect main" → Require status checks to pass:

- remove `e2e-full-matrix (chromium)`
- remove `e2e-full-matrix (firefox)`
- remove `e2e-full-matrix (mobile-chrome)`
- remove `Browser test build`
- keep `e2e-foundation` (source GitHub Actions), which the ruleset file already
  requires; add it if the live ruleset does not list it yet

Save, merge, then confirm with `pnpm check:branch-ruleset -- --live`, which
passes only when the live ruleset matches `.github/rulesets/protect-main.json`.
Applying the file with the GitHub CLI command below makes the same edit.

## How the owner applies it

Either way takes a few minutes and can be undone in one click.

**GitHub website.** Settings → Rules → Rulesets → "Protect main" → replace its
rules with the ones in `.github/rulesets/protect-main.json`, or delete it and
use **New ruleset → Import a ruleset** with that file. Save.

**GitHub CLI** (updates the existing ruleset in place):

```bash
gh api -X PUT repos/verifymzansi-VM/verifymzansi-VM/rulesets/24360296 --input .github/rulesets/protect-main.json
```

Optional: Settings → General → "Allow auto-merge" lets a pull request merge
itself once every required check is green.

**Rollback:** Settings → Rules → Rulesets → "Protect main" → set enforcement to
"Disabled" (or re-apply the two original rules). No code changes.

## Next's built-in type check

`next build` checks TypeScript unless `typescript.ignoreBuildErrors` is set.
Only one CI build skips it, by setting `VERIFYMZANSI_SKIP_NEXT_TYPECHECK=1`:
`bundle-analysis`, which measures the bundle. `lint-type-security` runs the full
typecheck on the same commit, and `build-route-verify`, the Cloudflare candidate
and the deploy always run Next's check: `build:cloudflare` refuses to start when
the variable is set (`scripts/lib/next-typecheck-skip.cjs`, tested by
`scripts/next-typecheck-skip.test.mjs`).

## Coverage thresholds

The source of truth is `vitest.config.ts`. Regular core-coverage thresholds are
74% statements, 63% branches, 81% functions and 75% lines. Strict main-push
thresholds are 75%, 64%, 82% and 76%, respectively, selected by
`STRICT_COVERAGE`. The coverage lane excludes the sensitive UI suites listed in
`src/test/coverage-excluded-suites.ts`; CI runs them in their own lane
(`unit-coverage-excluded`) and the local blocking lane still runs them.

## Test and check changes label

`.github/workflows/check-changes.yml` labels every pull request into `main`
`checks-changed` or `checks-clean` and keeps one comment that says in plain
words whether it:

- deletes test files, or renames or moves them out of the vitest and Playwright
  include patterns on `main` (for example `.test.ts` to `.test.mts`, or `src/`
  to `scripts/`);
- removes test cases (removed and added test cases are counted separately, so
  swapping real tests for empty ones is reported; a table-driven test's
  `.each(...)` table is part of it, so emptying the table is reported) or
  database behaviour checks (`record(...)` calls);
- adds skip, only, todo, fails or fixme marks, including aliases, bracket calls
  and context skips such as `ctx.skip()`, `ctx["skip"]()`, `const s = ctx.skip`
  and `testInfo.fixme()`;
- changes the files that configure the checks: coverage thresholds and the unit
  test setup, audit baselines and the dependency audit, rulesets, workflows,
  code owners and Dependabot, check scripts and every `scripts/lib` file they
  import, the database behaviour checks and the reviewed access list, lint,
  type, duplication, Lighthouse and scanner configuration, Playwright
  configuration, the browser test skip policy, visual baselines, database
  contract steps, `next.config.js`, and the package manager settings, lockfile
  and dependency patches;
- changes a command `main`'s CI runs: every `package.json` script its workflows
  call with `pnpm <name>` or `pnpm run <name>`, and the scripts those call
  through `pnpm` or `npm run` (plus any script named like a test or check), or
  edits a script file those commands execute, found from their command lines and
  the files under `scripts/` they import (for example
  `scripts/lint-foundation-sql.mjs`, `scripts/test-foundation-*.mjs` and
  `scripts/lib/foundation-sql-checks.mjs`);
- adds dependencies, takes a dependency from outside the registry (`github:`,
  `npm:` aliases, `file:`, `link:`, `workspace:`, URLs, git) or by dist-tag
  (`latest`, `next`), adds or changes overrides, changes anything else under
  `pnpm` or the bundled dependencies, lets more packages run install scripts, or
  changes `packageManager`. Both `package.json` files, at the head and at the
  merge base, are read through the GitHub API and compared as parsed JSON.

The comment is rewritten on every push and each list in it is capped. The label
is for the reviewer and is not a required check.

It fails closed. The label is set to `checks-changed` before anything is read
(by the job's first step, through the API, before checkout) and moves to
`checks-clean` only after a clean verdict has been written. A run that errors or
times out leaves `checks-changed` and the comment "Could not check this PR;
treat it as changing checks". Whatever it cannot read (binary files, diffs
GitHub leaves out, lines over 2,000 characters, a file list GitHub cut short)
counts as changing checks.

It reads lines, not meaning. These are not detected, so reviewers still read
test changes:

- deleting the assertions inside a test that stays, or making a test pass
  without testing anything;
- a mark reached in a way a single line does not show:
  `Reflect.get(ctx, "skip")()`, a computed key such as `ctx[name]()` or
  `ctx["sk" + "ip"]()`, or a mark split across lines;
- a helper in ordinary (non-test) code that skips or focuses tests, such as a
  `skipUnless(...)` in `src/` that calls `test.skip` through a variable; marks
  in such code are found only when the test function is named on the line;
- a table-driven test whose table is a variable (`it.each(rows)`): the table is
  read only where it is written inline, so emptying `rows` elsewhere is not
  seen;
- script files a CI command reaches other than through its command line or a
  relative import under `scripts/` (dynamic paths, imports from `src/`).

It runs on `pull_request_target`, so the workflow and its script
(`scripts/check-changed-checks.mjs`, `scripts/lib/check-changes.mjs`) always
come from `main`. It checks out nothing from the pull request and reads its diff
only through the GitHub API; the pull request's own text plays no part.

A pull request that changes workflows can still rewrite its own verdict: a
workflow it adds runs on its own branch with a token that can relabel the pull
request and edit the comment as the same bot. So when a pull request is flagged
for changing the CI workflows, the reviewer checks the guard's verdict by hand:
open the latest "Check changes" run for the pull request's head commit and
compare its log line with the label and comment.

The detection is tested by `scripts/check-changes.test.mjs`. To see the verdict
for local work, compare it with the merge base, as the pull request would be:

```bash
base="$(git fetch -q origin main && git merge-base origin/main HEAD)"
```

```bash
git diff "$base" | node scripts/check-changed-checks.mjs --diff -
```

When the diff changes `package.json`, pass the merge base's copy too, or the
verdict reports `package.json` as unreadable:

```bash
git show "$base:package.json" > /tmp/base-package.json
```

```bash
git diff "$base" | BASE_PACKAGE_JSON=/tmp/base-package.json node scripts/check-changed-checks.mjs --diff -
```

A local run reads the test configuration, workflows and scripts from the working
tree rather than from `main`.

## Deployment enforcement

`.github/workflows/deploy.yml` requires successful main-push CI for the exact
target commit, including tag and manual deploys.
`scripts/check-deployment-ci.ts` reads GitHub's workflow API with
`actions: read`; missing, failed, cancelled, unrelated or unfinished CI fails
closed. A newer failed attempt is not hidden by an older successful run. Rerun
CI successfully before retrying deployment. A manual run (Actions → Deploy → Run
workflow) gets the same check for the one commit it checks out and deploys
(`src/__tests__/deployment-workflow.test.ts`). In each deploy job the check runs
after checkout and dependency install, and before any step is given a provider
credential or anything is built. The earlier "Staging configured" job runs
before it: it only checks which staging secrets are set and that the staging
secret key belongs to the staging project.

The automatic `workflow_run` path additionally checks source repository, branch,
event and conclusion. A release tag must target a commit already checked by main
CI. Direct manual CLI deployment remains an operator-controlled path and must
follow the launch/approval runbook. Restrict Cloudflare and GitHub credentials
to the intended deployment operators.

The "Update Visual Baselines" workflow pushes refreshed pictures to a
`bot/visual-baselines-<run>` branch for review; it never pushes to `main`.

## Evidence and secrets

Configure public build settings, Supabase service credentials and
deployment/provider secrets through GitHub Actions secrets; never place
privileged values in workflow source.

`STAGING_APP_URL` must identify an isolated environment. `PRODUCTION_APP_URL`
enables scheduled synthetic/deep-readiness monitoring. Missing configuration can
skip scheduled/advisory jobs, so confirm their actual execution rather than
interpreting an overall green workflow as proof of provider availability.

## Shared audit registry and required domain lanes

The maintained check policy is `scripts/lib/check-registry.ts`. CI partitions
must use its IDs and retain version-2 reports with skips and unavailable
results. Mutation testing is a local trial only (`pnpm test:mutation`, see
[the trial note](testing/mutation-trial.md)), not a CI check; the former
security canaries (four assertions already made by unit tests) were removed. A
missing/disabled CodeQL job is explicitly unavailable security coverage.
Required local omissions are INCOMPLETE, never release GO.
