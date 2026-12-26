import { readFileSync, readdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parse as parseToml } from "smol-toml";
import {
  collectStagingSecrets,
  OPTIONAL_STAGING_DIDIT_SECRETS,
  STAGING_WORKER_SECRETS,
} from "../../scripts/prepare-staging-worker-secrets.mjs";
import { deployedVersionProblem } from "../../scripts/check-staging-deployed-version.mjs";
import { WORKERS } from "../../scripts/release-rollback.mjs";
import {
  withPendingSecretBindings,
  inspectSecretBindings,
} from "../../scripts/lib/cloudflare-deployment-bindings.mjs";

describe("production deployment wiring", () => {
  const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
  it("starts after main CI and keeps one serialized production rollout", () => {
    expect(workflow.on.workflow_run).toEqual({
      workflows: ["CI"],
      types: ["completed"],
      branches: ["main"],
    });
    // One queue per target: every production release (CI-triggered or a
    // manual production run) is in "deploy-production", as before; a manual
    // staging rehearsal is in "deploy-staging" and cannot cancel it.
    expect(workflow.concurrency).toEqual({
      group:
        "deploy-${{ github.event_name == 'workflow_dispatch' && inputs.environment || 'production' }}",
      "cancel-in-progress": false,
    });
    for (const condition of [
      "conclusion == 'success'",
      "event == 'push'",
      "head_branch == 'main'",
      "head_repository.full_name == github.repository",
      "head_sha == github.sha",
    ])
      expect(workflow.jobs.deploy.if).toContain(condition);
    const steps = workflow.jobs.deploy.steps;
    expect(
      steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@")).with.ref
    ).toBe("${{ env.DEPLOY_TARGET_SHA }}");
    expect(
      steps.find(
        (step: { name?: string }) => step.name === "Verify London release and API contracts"
      ).run
    ).toBe("pnpm run preflight:foundation -- --provisioned-runtime");
  });
  it("uses additive secrets atomically and tags the actual deployed source", () => {
    const step = workflow.jobs.deploy.steps.find(
      (step: { name?: string }) => step.name === "Deploy to Cloudflare"
    );
    expect(step.run).toContain("deploy --env production");
    expect(step.run).toContain('--secrets-file "$RUNNER_TEMP/cloudflare-candidate-secrets.json"');
    expect(step.run).toContain('--tag "$DEPLOY_TARGET_SHA"');
    for (const worker of ["Rate Limiter", "Retention Cleanup", "Payment Cleanup", "Ops Jobs"])
      expect(
        workflow.jobs.deploy.steps.find(
          (step: { name?: string }) => step.name === `Deploy ${worker} Worker`
        ).run
      ).toContain("--secrets-file");
  });
  type RollbackStep = {
    id?: string;
    name?: string;
    if?: string;
    run?: string;
    uses?: string;
    with?: Record<string, unknown>;
    "continue-on-error"?: unknown;
    "timeout-minutes"?: unknown;
  };
  // Each Worker a list of steps deploys, as `<config>#<env>` ("" is the top
  // level, whether written `--env=""` or left out).
  const deployedWorkers = (steps: RollbackStep[]) =>
    steps
      .flatMap((step) =>
        [
          ...(step.run ?? "")
            .replace(/\s+/g, " ")
            .matchAll(
              /(?:wrangler|opennextjs-cloudflare) deploy((?: --?[\w-]+(?:[= ](?:"[^"]*"|[^\s-][^\s]*))?)*)/g
            ),
        ].map((match) => {
          const config = /--config[= ]"?([^\s"]+)/.exec(match[1])?.[1] ?? "wrangler.toml";
          const env = /--env(?:=| )(?:"([^"]*)"|(\S+))/.exec(match[1]);
          return `${config}#${env ? (env[1] ?? env[2]) : ""}`;
        })
      )
      .sort();
  const listed = (target: "production" | "staging") =>
    WORKERS[target].map((worker) => `${worker.config}#${worker.env ?? ""}`).sort();

  it("rolls back only through the release-rollback script, in the deploy workflow only", () => {
    // No step rolls back or shifts traffic directly or through an action; the
    // script runs only in the four record and restore steps.
    const direct = /\bwrangler\b[^\n]*\b(rollback|versions\s+deploy)\b/i;
    const script = new Map<string, string>();
    for (const file of readdirSync(".github/workflows")) {
      const parsed = parse(readFileSync(path.join(".github/workflows", file), "utf8"));
      for (const [jobName, job] of Object.entries(parsed.jobs ?? {}) as [
        string,
        { steps?: RollbackStep[] },
      ][])
        for (const step of job.steps ?? []) {
          const where = `${file} ${jobName} ${step.name ?? step.uses ?? ""}`;
          expect(step.run ?? "", where).not.toMatch(direct);
          expect(JSON.stringify(step.with ?? {}), where).not.toMatch(/rollback|versions\s+deploy/i);
          if (/rollback[\w.-]*\.(sh|mjs|cjs|js|ts)\b/.test(step.run ?? ""))
            script.set(`${file} ${jobName} ${step.id}`, step.run ?? "");
        }
    }
    expect(Object.fromEntries(script)).toEqual({
      "deploy.yml deploy-staging staging-record":
        "node scripts/release-rollback.mjs record --target=staging",
      "deploy.yml deploy-staging staging-rollback":
        "node scripts/release-rollback.mjs restore --target=staging",
      "deploy.yml deploy record-versions":
        "node scripts/release-rollback.mjs record --target=production",
      "deploy.yml deploy rollback": "node scripts/release-rollback.mjs restore --target=production",
    });
  });

  it("records every production Worker before the first change and rolls all back on failure", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["staging-config", "deploy-staging", "deploy"]);
    const steps = workflow.jobs.deploy.steps as RollbackStep[];
    const at = (id: string) => steps.findIndex((step) => step.id === id);
    const record = at("record-versions");
    const firstChange = at("deploy-monitor");
    const health = at("health-check");
    const rollback = at("rollback");
    expect(steps[record - 1].name).toBe("Recheck main immediately before production changes");
    expect(firstChange).toBe(record + 1);
    expect(steps[record].if).toBeUndefined();
    expect(health).toBeGreaterThan(firstChange);
    expect(rollback).toBeGreaterThan(health);
    expect(steps[rollback].name).toBe("Roll back every Worker");
    expect(steps[rollback].if).toBe(
      "(failure() || cancelled()) && steps.deploy-monitor.outcome != 'skipped'"
    );
    expect(typeof steps[rollback]["timeout-minutes"]).toBe("number");
    // Every step that changes Cloudflare sits between the record and the rollback.
    const changesProduction = (step: RollbackStep) =>
      /wrangler\s+(deploy|secret|versions|rollback)|opennextjs-cloudflare\s+(deploy|upload)/.test(
        step.run ?? ""
      ) || /wrangler-action/.test(step.uses ?? "");
    // The video copies Worker deploys after the release is healthy and never
    // fails it (continue-on-error, with a warning), so it is not rolled back.
    const videoCopies = at("deploy-video-copies");
    expect(videoCopies).toBeGreaterThan(rollback);
    expect(steps[videoCopies]["continue-on-error"]).toBe(true);
    // A failed settings recheck (after the rollback step) must not skip it;
    // a cancel or an unhealthy release does.
    expect(steps[videoCopies].if).toBe(
      "${{ !cancelled() && steps.health-check.outcome == 'success' }}"
    );
    expect(steps[videoCopies + 1].if).toBe(
      "${{ !cancelled() && steps.deploy-video-copies.outcome == 'failure' }}"
    );
    steps.forEach((step, index) => {
      if (index === videoCopies) return;
      if (changesProduction(step)) {
        expect(index, step.name).toBeGreaterThan(record);
        expect(index, step.name).toBeLessThan(health);
      }
    });
    // Nothing from the record to the rollback may hide a failure.
    for (const step of steps.slice(record, rollback + 1))
      expect(step["continue-on-error"], step.name).toBeUndefined();
    // Adding a Worker without rollback cover (or dropping one) fails here.
    expect(deployedWorkers(steps.slice(0, health))).toEqual(listed("production"));
    expect(WORKERS.production).toHaveLength(7);
  });

  it("gives staging the same cover, and the one rehearsal fails only a manual staging run", () => {
    expect(workflow.on.workflow_dispatch.inputs.rehearse_rollback).toMatchObject({
      type: "boolean",
      default: false,
    });
    const steps = workflow.jobs["deploy-staging"].steps as RollbackStep[];
    const at = (id: string) => steps.findIndex((step) => step.id === id);
    const deploys = steps.flatMap((step, index) => (deployedWorkers([step]).length ? [index] : []));
    expect(deployedWorkers(steps)).toEqual(listed("staging"));
    expect(at("staging-record")).toBe(deploys[0] - 1);
    expect(steps[deploys[0]].id).toBe("staging-offload");
    const rollback = at("staging-rollback");
    expect(rollback).toBeGreaterThan(steps.findIndex((step) => /playwright/.test(step.run ?? "")));
    expect(steps[rollback].if).toBe(
      "(failure() || cancelled()) && steps.staging-offload.outcome != 'skipped'"
    );
    const rehearsal = steps.findIndex(
      (step) => step.name === "Fail on purpose to rehearse the rollback"
    );
    expect(rehearsal).toBeGreaterThan(at("staging-version"));
    expect(rehearsal).toBeLessThan(rollback);
    expect(steps[rehearsal].if).toBe(
      "github.event_name == 'workflow_dispatch' && inputs.environment == 'staging' && inputs.rehearse_rollback"
    );
    expect(steps[rehearsal].run).toMatch(/exit 1\s*$/);
    for (const step of steps.slice(at("staging-record"), rollback + 1))
      expect(step["continue-on-error"], step.name).toBeUndefined();
  });

  it("documents the automatic rollback, the database rule and the manual fallback for every Worker", () => {
    const runbook = readFileSync("docs/RUNBOOK.md", "utf8");
    const automatic = runbook.slice(
      runbook.indexOf("### Rollback on Failure"),
      runbook.indexOf("### Manual rollback (all Workers)")
    );
    expect(automatic).toContain("scripts/release-rollback.mjs");
    expect(automatic).toContain("**Database updates are never undone**");
    expect(automatic).toContain("rehearse_rollback");
    expect(automatic).toContain("has not been run yet");
    const manual = runbook.slice(runbook.indexOf("### Manual rollback (all Workers)"));
    expect(manual).toContain("gh workflow disable deploy.yml");
    for (const config of [
      ...WORKERS.production.filter((worker) => worker.config !== "wrangler.toml"),
      { config: "wrangler.video-copies.toml" },
    ].map((worker) => worker.config))
      expect(manual).toContain(`wrangler rollback <version-id> --config ${config}`);
    expect(manual).toContain("wrangler rollback <version-id> --env production");
  });
  it("rechecks the live sign-in settings after the rollback step, read-only, with its own token", () => {
    type Step = { id?: string; name?: string; if?: string; run?: string; env?: object };
    const steps = workflow.jobs.deploy.steps as Step[];
    const at = (id: string) => steps.findIndex((step) => step.id === id);
    const rollback = steps.findIndex((step) =>
      (step.if ?? "").startsWith("(failure() || cancelled())")
    );
    const check = at("auth-settings");
    expect(steps[check].name).toBe("Recheck live sign-in settings");
    expect(rollback).toBeGreaterThan(at("health-check"));
    // After the rollback step, so a settings difference never rolls code back,
    // and after the publishable-key settings check, whose failure it outlives.
    expect(check).toBeGreaterThan(rollback);
    expect(check).toBe(at("security-settings") + 1);
    expect(steps[check].if).toBe(
      "${{ !cancelled() && steps.security-settings.outcome != 'skipped' }}"
    );
    expect(steps[check].run).toBe("pnpm auth:settings:check");
    expect(steps[at("public-browser")].if).toBe(
      "${{ !cancelled() && steps.auth-settings.outcome != 'skipped' }}"
    );
    expect(steps[at("public-verify")].if).toBe(
      "${{ !cancelled() && steps.public-browser.outcome == 'success' }}"
    );
    expect(steps[check].env).toEqual({
      SUPABASE_ACCESS_TOKEN: "${{ secrets.SUPABASE_ACCESS_TOKEN }}",
    });
    expect(workflow.jobs.deploy.environment).toBe("production");
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["auth:settings:check"]).toBe("tsx scripts/check-auth-settings.ts");
    expect(pkg.scripts["test:tooling"]).toContain("scripts/check-auth-settings.test.ts");
    // The owner's steps, the secret's name and the Pro-plan note are documented.
    const runbook = readFileSync("docs/RUNBOOK.md", "utf8");
    expect(runbook).toContain("### Live sign-in settings check");
    expect(runbook).toContain("SUPABASE_ACCESS_TOKEN");
    expect(runbook).toContain("password_hibp_enabled");
  });
});

describe("manual deploys need green CI on main for the exact commit", () => {
  const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
  type Step = {
    name?: string;
    uses?: string;
    run?: string;
    if?: string;
    with?: Record<string, unknown>;
    env?: Record<string, string>;
    "continue-on-error"?: unknown;
  };
  const check = "pnpm exec tsx scripts/check-deployment-ci.ts";

  it.each(["deploy", "deploy-staging"])(
    "%s checks CI for the deployed SHA before any credential, build or deploy step",
    (jobName) => {
      const job = workflow.jobs[jobName];
      const steps = job.steps as Step[];
      // One SHA, fixed at job start, is both checked out and checked.
      expect(job.env.DEPLOY_TARGET_SHA).toBe(
        "${{ github.event.workflow_run.head_sha || github.sha }}"
      );
      expect(steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.ref).toBe(
        "${{ env.DEPLOY_TARGET_SHA }}"
      );
      expect(job.permissions.actions).toBe("read");
      const at = steps.findIndex((step) => step.run === check);
      expect(at).toBeGreaterThan(-1);
      // Runs for every trigger, a manual run included, and cannot be skipped
      // or softened, nor pointed at another commit.
      expect(steps[at].if).toBeUndefined();
      expect(steps[at]["continue-on-error"]).toBeUndefined();
      expect(steps[at].env).toEqual({ GITHUB_TOKEN: "${{ github.token }}" });
      // Nothing before it holds a secret; every build and deploy comes after.
      for (const step of steps.slice(0, at)) expect(JSON.stringify(step)).not.toContain("secrets.");
      const builds = steps
        .map((step, index) => ({ index, run: step.run ?? "" }))
        .filter(({ run }) => /opennextjs-cloudflare|wrangler|pnpm (run )?build/.test(run));
      expect(builds.length).toBeGreaterThan(0);
      for (const { index } of builds) expect(index).toBeGreaterThan(at);
    }
  );

  it("reads CI again in the last step before the first production change", () => {
    const steps = workflow.jobs.deploy.steps as Array<Step & { id?: string }>;
    const record = steps.findIndex((step) => step.id === "record-versions");
    const recheck = steps[record - 1];
    expect(recheck.name).toBe("Recheck main immediately before production changes");
    expect(recheck.run?.trim().split("\n").at(-1)?.trim()).toBe(check);
    expect(recheck.if).toBeUndefined();
    expect(recheck["continue-on-error"]).toBeUndefined();
    expect(recheck.env).toEqual({ GITHUB_TOKEN: "${{ github.token }}" });
  });

  it("is the only CI gate a manual run gets: the job condition admits workflow_dispatch", () => {
    for (const jobName of ["deploy", "staging-config"])
      expect(workflow.jobs[jobName].if).toContain("github.event_name == 'workflow_dispatch'");
  });

  it("refuses when run for real against CI that did not pass for this commit", () => {
    const sha = "c".repeat(40);
    const success = {
      head_sha: sha,
      head_branch: "main",
      event: "push",
      status: "completed",
      conclusion: "success",
      head_repository: { full_name: "owner/platform" },
    };
    const dir = mkdtempSync(path.join(tmpdir(), "deploy-ci-gate-"));
    const stub = path.join(dir, "fake-github.mjs");
    writeFileSync(
      stub,
      "globalThis.fetch = async () => Response.json({ workflow_runs: JSON.parse(process.env.FAKE_RUNS) });\n"
    );
    const run = (runs: unknown[]) =>
      spawnSync(
        process.execPath,
        ["--import", "tsx", "--import", pathToFileURL(stub).href, "scripts/check-deployment-ci.ts"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            GITHUB_REPOSITORY: "owner/platform",
            DEPLOY_TARGET_SHA: sha,
            GITHUB_TOKEN: "fixture",
            FAKE_RUNS: JSON.stringify(runs),
          },
        }
      );
    try {
      for (const runs of [
        [],
        [{ ...success, status: "in_progress", conclusion: null }],
        [{ ...success, conclusion: "failure" }],
        [{ ...success, conclusion: "cancelled" }, success],
        [{ ...success, head_sha: "d".repeat(40) }],
      ]) {
        const result = run(runs);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("successful main-push CI for this exact commit");
      }
      expect(run([success]).status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("staging before production (M0.15b)", () => {
  const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
  type Step = { name?: string; run?: string; if?: string; env?: Record<string, string> };
  type Job = {
    if?: string;
    needs?: string[] | string;
    env?: Record<string, string>;
    environment?: string | { name: string };
    steps?: Step[];
  };
  const jobs = workflow.jobs as Record<string, Job>;
  const text = (value: unknown) => JSON.stringify(value);
  const secretsOf = (value: unknown) =>
    [...text(value).matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]);
  const wranglerStaging = (
    parseToml(readFileSync("wrangler.toml", "utf8")) as {
      env: { staging: { vars: Record<string, string> } };
    }
  ).env.staging.vars;

  it("allows staging to be skipped only on explicit owner override", () => {
    expect(jobs.deploy.needs).toEqual(["staging-config", "deploy-staging"]);
    for (const condition of [
      "!cancelled()",
      "needs.staging-config.result == 'success'",
      "needs.staging-config.outputs.configured == 'false' && needs.deploy-staging.result == 'skipped'",
      // A manual staging-only rehearsal never deploys production.
      "(github.event_name != 'workflow_dispatch' || inputs.environment == 'production')",
    ])
      expect(jobs.deploy.if).toContain(condition);
    expect(workflow.on.workflow_dispatch.inputs.environment.options).toEqual([
      "production",
      "staging",
    ]);
    for (const condition of [
      "conclusion == 'success'",
      "event == 'push'",
      "head_branch == 'main'",
      "head_repository.full_name == github.repository",
      "head_sha == github.sha",
    ])
      expect(jobs["staging-config"].if).toContain(condition);
    expect(jobs["deploy-staging"].needs).toBe("staging-config");
    expect(jobs["deploy-staging"].if).toBe("needs.staging-config.outputs.configured == 'true'");
  });

  it("skips, bypasses or fails staging on purpose, and probes the project first", () => {
    const steps = jobs["staging-config"].steps!;
    const decide = steps[0].run!;
    expect(steps[0].env?.STAGING_ENABLED).toBe("${{ vars.STAGING_ENABLED }}");
    expect(steps[0].env?.STAGING_BYPASS_UNTIL).toBe("${{ vars.STAGING_BYPASS_UNTIL }}");
    expect(decide).toContain("Staging disabled");
    expect(decide).toContain("72 * 3600");
    expect(decide).toContain("Staging skipped");
    expect(decide).toMatch(/Incomplete staging configuration[\s\S]*exit 1/);
    const probe = steps.find((step) => step.run?.includes("/auth/v1/health"));
    expect(probe?.run).toContain("Staging project paused/unreachable");
    const keyProbe = steps.find((step) => step.run?.includes("/auth/v1/admin/users"));
    expect(Object.keys(keyProbe?.env ?? {})).toEqual(["STAGING_FOUNDATION_SUPABASE_SECRET_KEY"]);
    expect(keyProbe?.run).not.toMatch(/echo[^\n]*\$STAGING_FOUNDATION_SUPABASE_SECRET_KEY/);
    // The secret key travels only in the apikey header.
    expect(keyProbe?.run).toContain('-H "apikey: $STAGING_FOUNDATION_SUPABASE_SECRET_KEY"');
    expect(keyProbe?.run).not.toContain("Authorization");
  });

  it("checks for exactly the secrets the staging Worker needs", () => {
    const declared = Object.keys(jobs["staging-config"].steps![0].env!).filter(
      (name) => name !== "STAGING_BYPASS_UNTIL" && name !== "STAGING_ENABLED"
    );
    expect(new Set(declared)).toEqual(
      new Set([
        "STAGING_CLOUDFLARE_API_TOKEN",
        ...STAGING_WORKER_SECRETS.map(([name]: [string, string]) => `STAGING_${name}`),
      ])
    );
    const prepare = jobs["deploy-staging"].steps!.find((step) =>
      step.run?.includes("prepare-staging-worker-secrets.mjs")
    );
    expect(new Set(Object.keys(prepare!.env!))).toEqual(
      new Set([
        "CLOUDFLARE_ACCOUNT_ID",
        ...STAGING_WORKER_SECRETS.map(([name]: [string, string]) => `STAGING_${name}`),
        ...OPTIONAL_STAGING_DIDIT_SECRETS.map(([name]: [string, string]) => `STAGING_${name}`),
      ])
    );
  });

  it("gives staging the Didit sandbox settings all together or not at all", () => {
    const env: Record<string, string> = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32) };
    const none = collectStagingSecrets(env);
    expect(none.problems.filter((problem) => problem.includes("DIDIT"))).toEqual([]);
    expect(none.secrets).not.toHaveProperty("DIDIT_API_KEY");

    const didit = {
      STAGING_DIDIT_API_KEY: "k".repeat(40),
      STAGING_DIDIT_WORKFLOW_ID: "c01535c5-63e7-4d14-b099-51b88e417e5d",
      STAGING_DIDIT_WEBHOOK_SECRET: "w".repeat(40),
    };
    const all = collectStagingSecrets({ ...env, ...didit });
    expect(all.problems.filter((problem) => problem.includes("DIDIT"))).toEqual([]);
    expect(all.secrets.DIDIT_WORKFLOW_ID).toBe(didit.STAGING_DIDIT_WORKFLOW_ID);
    expect(all.secrets.DIDIT_API_KEY).toBe(didit.STAGING_DIDIT_API_KEY);
    expect(all.secrets.DIDIT_WEBHOOK_SECRET).toBe(didit.STAGING_DIDIT_WEBHOOK_SECRET);

    const partial = collectStagingSecrets({ ...env, ...didit, STAGING_DIDIT_WEBHOOK_SECRET: "" });
    expect(partial.problems).toContain(
      "Set all of STAGING_DIDIT_API_KEY, STAGING_DIDIT_WORKFLOW_ID, STAGING_DIDIT_WEBHOOK_SECRET or none; missing: STAGING_DIDIT_WEBHOOK_SECRET"
    );
    expect(partial.secrets).not.toHaveProperty("DIDIT_API_KEY");

    const malformed = collectStagingSecrets({
      ...env,
      ...didit,
      STAGING_DIDIT_WORKFLOW_ID: "not-a-workflow",
    });
    expect(malformed.problems).toContain("STAGING_DIDIT_WORKFLOW_ID is malformed (uuid)");
    expect(JSON.stringify(malformed.problems)).not.toContain(didit.STAGING_DIDIT_API_KEY);
  });

  it("keeps the Didit settings out of the staging decision and production", () => {
    const decideEnv = Object.keys(jobs["staging-config"].steps![0].env!);
    expect(decideEnv.filter((name) => name.includes("DIDIT"))).toEqual([]);
    expect(JSON.stringify(jobs.deploy)).not.toContain("STAGING_DIDIT");
  });

  it("gives staging only STAGING_* secrets, scoped to the steps that need them", () => {
    for (const name of ["staging-config", "deploy-staging"]) {
      const secrets = secretsOf(jobs[name]);
      expect(secrets.length, name).toBeGreaterThan(0);
      for (const secret of secrets)
        expect(
          secret.startsWith("STAGING_") || secret === "CLOUDFLARE_ACCOUNT_ID",
          `${name} uses ${secret}`
        ).toBe(true);
      expect(secretsOf(jobs[name].env), `${name} job-level env`).toEqual([]);
    }
    const deploys = jobs["deploy-staging"].steps!.filter((step) =>
      /wrangler deploy|opennextjs-cloudflare deploy|check-staging-deployed-version/.test(
        step.run ?? ""
      )
    );
    for (const step of deploys)
      expect(step.env?.CLOUDFLARE_API_TOKEN, step.name).toBe(
        "${{ secrets.STAGING_CLOUDFLARE_API_TOKEN }}"
      );
    expect(text(jobs["deploy-staging"].environment)).toContain("staging");
    expect(jobs["deploy-staging"].env?.ENVIRONMENT).toBe("staging");
  });

  it("deploys only staging Workers, checks isolation first and smoke-tests this commit", () => {
    const runs = jobs["deploy-staging"].steps!.map((step) => step.run ?? "");
    const deploys = runs.filter((run) => /wrangler deploy|opennextjs-cloudflare deploy/.test(run));
    expect(deploys).toHaveLength(3);
    for (const run of deploys) expect(run).toContain("--env staging");
    expect(runs.join("\n")).not.toMatch(/--env production|--env=production/);
    const at = (needle: string) => runs.findIndex((run) => run.includes(needle));
    const firstDeploy = runs.findIndex((run) => deploys.includes(run));
    expect(runs[at("cloudflare:staging:isolation")]).toContain("--require-staging");
    expect(at("cloudflare:staging:isolation")).toBeLessThan(firstDeploy);
    expect(at("prepare-staging-worker-secrets.mjs")).toBeLessThan(firstDeploy);
    expect(at("export-cloudflare-public-env.mjs --env=staging")).toBeLessThan(firstDeploy);
    expect(at("check-staging-deployed-version.mjs")).toBeGreaterThan(firstDeploy);
    expect(at("playwright.staging.config.ts")).toBeGreaterThan(
      at("check-staging-deployed-version.mjs")
    );
  });

  it("deploys production's companion Workers to their top-level environment explicitly", () => {
    for (const config of ["wrangler.offload.toml", "wrangler.rate-limiter.toml"]) {
      const step = jobs.deploy.steps!.find((candidate) => candidate.run?.includes(config));
      expect(step?.run, config).toContain('--env=""');
    }
  });

  it("keeps the public staging values in the workflows in step with wrangler.toml", () => {
    const keepalive = parse(readFileSync(".github/workflows/staging-keepalive.yml", "utf8"));
    for (const env of [jobs["staging-config"].env!, keepalive.jobs.keepalive.env]) {
      expect(env.STAGING_SUPABASE_URL).toBe(wranglerStaging.FOUNDATION_SUPABASE_URL);
      expect(env.STAGING_PUBLISHABLE_KEY).toBe(wranglerStaging.FOUNDATION_SUPABASE_PUBLISHABLE_KEY);
    }
    expect(keepalive.on.schedule).toHaveLength(1);
    // Only once the owner switches staging on.
    expect(keepalive.jobs.keepalive.if).toBe("vars.STAGING_ENABLED == 'true'");
    expect(secretsOf(keepalive)).toEqual([]);
  });

  it("prepares the staging secrets without printing or accepting malformed values", () => {
    const env: Record<string, string> = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32) };
    const hex = "0123456789abcdef".repeat(4);
    for (const [name, rule] of STAGING_WORKER_SECRETS as [string, string][])
      env[`STAGING_${name}`] =
        rule === "hex64"
          ? hex
          : rule === "supabase-secret"
            ? "sb_secret_" + "s".repeat(24) // secret-scan: allow synthetic shape only
            : rule === "resend"
              ? "re_" + "r".repeat(20) // secret-scan: allow synthetic shape only
              : "x".repeat(40);
    const good = collectStagingSecrets(env);
    expect(good.problems).toEqual([]);
    expect(good.secrets).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
    expect(good.secrets.R2_ACCOUNT_ID).toBe(env.CLOUDFLARE_ACCOUNT_ID);
    // Cloudflare's published always-pass Turnstile test secret.
    expect(good.secrets.TURNSTILE_SECRET_KEY).toMatch(/^1x0{31}AA$/);
    const bad = collectStagingSecrets({
      ...env,
      STAGING_HMAC_SECRET: "0".repeat(64),
      STAGING_RESEND_API_KEY: "",
    });
    expect(bad.problems).toEqual([
      "STAGING_HMAC_SECRET is malformed (hex64)",
      "STAGING_RESEND_API_KEY is missing",
    ]);
    expect(JSON.stringify(bad.problems)).not.toContain(hex);
  });

  it("confirms the deployed staging version by its commit tag", () => {
    const sha = "a".repeat(40);
    expect(deployedVersionProblem(["v1"], [{ annotations: { "workers/tag": sha } }], sha)).toBe(
      null
    );
    expect(deployedVersionProblem(["v1"], [{ annotations: {} }], sha)).toMatch(/tagged "\(none\)"/);
    expect(deployedVersionProblem(["v1", "v2"], [], sha)).toMatch(/split over 2 versions/);
  });
});

describe("staging decision (the staging-config bash block, run for real)", () => {
  const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
  const decide = workflow.jobs["staging-config"].steps[0];
  const secretNames = Object.keys(decide.env).filter(
    (name: string) => name !== "STAGING_BYPASS_UNTIL" && name !== "STAGING_ENABLED"
  );
  const allSecrets = Object.fromEntries(
    secretNames.map((name: string) => [name, "synthetic-value"])
  );
  const iso = (offsetHours: number, seconds = false) =>
    new Date(Date.now() + offsetHours * 3_600_000)
      .toISOString()
      .slice(0, seconds ? 19 : 16)
      .concat("Z");

  const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
  const bash = process.platform === "win32" && existsSync(gitBash) ? gitBash : "bash";

  function run(env: Record<string, string>) {
    const dir = mkdtempSync(path.join(tmpdir(), "vm-staging-decide-"));
    try {
      const script = path.join(dir, "decide.sh");
      const output = path.join(dir, "output");
      writeFileSync(script, decide.run);
      writeFileSync(output, "");
      const result = spawnSync(bash, [script], {
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH,
          ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
          ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: path.join(dir, "summary"),
          STAGING_ONLY: "false",
          ...env,
        },
        encoding: "utf8",
        windowsHide: true,
      });
      return {
        status: result.status,
        configured: /configured=(\w+)/.exec(readFileSync(output, "utf8"))?.[1],
        log: result.stdout + result.stderr,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("skips staging cleanly when STAGING_ENABLED is not true", () => {
    const disabled = run({});
    expect([disabled.status, disabled.configured]).toEqual([0, "false"]);
    expect(disabled.log).toContain("Staging disabled");
    const explicitFalse = run({ ...allSecrets, STAGING_ENABLED: "false" });
    expect([explicitFalse.status, explicitFalse.configured]).toEqual([0, "false"]);
    expect(explicitFalse.log).toContain("Staging disabled");
  });

  it("counts all 15 staging secrets when STAGING_ENABLED=true, the deploy token included", () => {
    expect(secretNames).toHaveLength(15);
    expect(secretNames).toContain("STAGING_CLOUDFLARE_API_TOKEN");
    const none = run({ STAGING_ENABLED: "true" });
    expect([none.status, none.configured]).toEqual([1, undefined]);
    expect(none.log).toContain("Incomplete staging configuration");
    const all = run({ ...allSecrets, STAGING_ENABLED: "true" });
    expect([all.status, all.configured]).toEqual([0, "true"]);
    const { STAGING_CLOUDFLARE_API_TOKEN: _token, ...withoutToken } = allSecrets;
    const noToken = run({ ...withoutToken, STAGING_ENABLED: "true" });
    expect(noToken.status).toBe(1);
    expect(noToken.log).toMatch(/Incomplete staging configuration.*STAGING_CLOUDFLARE_API_TOKEN/);
    const onlyToken = run({
      STAGING_CLOUDFLARE_API_TOKEN: "synthetic-value",
      STAGING_ENABLED: "true",
    });
    expect(onlyToken.status).toBe(1);
    expect(onlyToken.log).toContain("STAGING_RESEND_API_KEY");
  });

  it("obeys only a strictly formatted bypass time at most 72 hours ahead when staging is enabled", () => {
    for (const until of [iso(24), iso(71, true)]) {
      const bypassed = run({
        ...allSecrets,
        STAGING_ENABLED: "true",
        STAGING_BYPASS_UNTIL: until,
      });
      expect([bypassed.status, bypassed.configured], until).toEqual([0, "false"]);
      expect(bypassed.log).toContain("Owner override active");
    }
    for (const until of [
      "tomorrow",
      "+48 hours",
      "now + 1 day",
      iso(24).replace("Z", "+00:00"),
      iso(24).replace("T", " "),
      "2026-13-40T99:99Z",
      iso(-1),
      iso(80),
    ]) {
      const ignored = run({
        ...allSecrets,
        STAGING_ENABLED: "true",
        STAGING_BYPASS_UNTIL: until,
      });
      expect([ignored.status, ignored.configured], until).toEqual([0, "true"]);
      expect(ignored.log, until).toMatch(/::warning::STAGING_BYPASS_UNTIL .*ignored/);
    }
  });

  it("fails a staging-only rehearsal that cannot run, and ignores the bypass there", () => {
    expect(run({ STAGING_ONLY: "true" }).status).toBe(1);
    const rehearsal = run({ ...allSecrets, STAGING_ONLY: "true", STAGING_BYPASS_UNTIL: iso(24) });
    expect([rehearsal.status, rehearsal.configured]).toEqual([0, "true"]);
  });
});

describe("CI browser installation", () => {
  it("installs the browser test lane's dependencies without the former installer cutoff", () => {
    // The stub suite's e2e-full-matrix was retired; e2e-foundation is the browser lane.
    const job = parse(readFileSync(".github/workflows/e2e-foundation.yml", "utf8")).jobs.browser;
    const install = job.steps.find(
      (step: { uses?: string }) => step.uses === "./.github/actions/install-browsers"
    );
    expect(install).toBeDefined();
    expect(install["timeout-minutes"]).toBeUndefined();
    const action = parse(readFileSync(".github/actions/install-browsers/action.yml", "utf8"));
    expect(action.runs.steps.map((step: { run?: string }) => step.run).join("\n")).toContain(
      "https://archive.ubuntu.com/ubuntu"
    );
    expect(action.runs.steps.at(-1).run).toContain(
      'pnpm exec playwright install --with-deps "${selected_browsers[@]}"'
    );
  });
});

describe("pending deployment secret validation", () => {
  const marker = "synthetic-value-that-must-not-appear-in-reports";
  it("checks new bindings without requiring them in the previous deployment or returning values", () => {
    const pending = withPendingSecretBindings([{ name: "OLD", type: "secret_text" }], {
      NEW: marker,
    });
    expect(inspectSecretBindings(pending, ["OLD", "NEW"], [])).toEqual({
      missing: [],
      unsafe: [],
      forbidden: [],
    });
    expect(JSON.stringify(pending)).not.toContain(marker);
    expect(inspectSecretBindings(pending, ["MISSING"], []).missing).toEqual(["MISSING"]);
  });
  it("does not hide production bypass bindings", () => {
    const pending = withPendingSecretBindings([], { PLAYWRIGHT_TEST_MODE: marker });
    expect(inspectSecretBindings(pending, [], ["PLAYWRIGHT_TEST_MODE"]).forbidden).toEqual([
      "PLAYWRIGHT_TEST_MODE",
    ]);
  });
  it.each([null, [], {}, { KEY: "short" }, { KEY: " " + marker }, { KEY: 12 }])(
    "rejects malformed planned secrets without exposing their contents",
    (value) => {
      expect(() => withPendingSecretBindings([], value)).toThrow("Invalid pending secret bindings");
    }
  );
  it("creates distinct matching app and Worker credentials outside the checkout", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "vm-deployment-secrets-"));
    const keys = [
      "FOUNDATION_SUPABASE_SECRET_KEY",
      "FOUNDATION_PHONE_OTP_KEY",
      "INTERNAL_JOBS_SECRET",
      "OPS_JOBS_SECRET",
      "TURNSTILE_SECRET_KEY",
      "HEALTH_DIAGNOSTIC_TOKEN",
      "RATE_LIMITER_API_KEY",
      "SITE_MONITOR_API_KEY",
    ];
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GITHUB_ACTIONS: "true",
      RUNNER_TEMP: dir,
      ...Object.fromEntries(keys.map((key) => [key, marker + key])),
    };
    try {
      const result = spawnSync(
        process.execPath,
        ["scripts/prepare-cloudflare-candidate-secrets.mjs", "--include-workers"],
        { env, encoding: "utf8", windowsHide: true }
      );
      expect(result.status, result.stderr).toBe(0);
      const read = (file: string) => JSON.parse(readFileSync(path.join(dir, file), "utf8"));
      const app = read("cloudflare-candidate-secrets.json");
      expect(read("cloudflare-cleanup-secrets.json")).toEqual({
        WORKER_API_KEY: app.INTERNAL_JOBS_SECRET, // secret-scan: allow synthetic runtime reference
      });
      expect(read("cloudflare-limiter-secrets.json")).toEqual({
        WORKER_API_KEY: app.RATE_LIMITER_API_KEY, // secret-scan: allow synthetic runtime reference
      });
      expect(read("cloudflare-ops-secrets.json")).toEqual({ OPS_JOBS_SECRET: app.OPS_JOBS_SECRET });
      expect(read("cloudflare-monitor-secrets.json")).toEqual({
        MONITOR_API_KEY: env.SITE_MONITOR_API_KEY,
      });
      expect(app).not.toHaveProperty("SITE_MONITOR_API_KEY");
      expect(app).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
      expect(result.stdout).not.toContain(marker);
      expect(existsSync(path.join(process.cwd(), "cloudflare-candidate-secrets.json"))).toBe(false);
    } finally {
      expect(path.dirname(path.resolve(dir))).toBe(path.resolve(tmpdir()));
      expect(path.basename(dir)).toMatch(/^vm-deployment-secrets-/);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("public production build settings", () => {
  it("exports only public bindings and rejects a mismatched browser build", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "vm-public-build-settings-"));
    const file = path.join(dir, "github-env");
    const marker = "synthetic-private-value-that-must-not-be-exported";
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GITHUB_ACTIONS: "true",
      GITHUB_ENV: file,
      HMAC_SECRET: marker,
    };
    for (const name of Object.keys(env)) if (name.startsWith("NEXT_PUBLIC_")) delete env[name];
    try {
      const run = (changes = {}) =>
        spawnSync(process.execPath, ["scripts/export-cloudflare-public-env.mjs"], {
          env: { ...env, ...changes },
          encoding: "utf8",
          windowsHide: true,
        });
      const good = run();
      expect(good.status, good.stderr).toBe(0);
      const exported = readFileSync(file, "utf8");
      expect(exported).toContain(
        "NEXT_PUBLIC_SUPABASE_URL=https://gntzjtuncsyefujajmjy.supabase.co"
      );
      expect(exported).not.toContain("NEXT_PUBLIC_DATA_BACKEND");
      expect(
        exported
          .split("\n")
          .filter(Boolean)
          .every((line) => line.startsWith("NEXT_PUBLIC_"))
      ).toBe(true);
      expect(exported).not.toContain(marker);
      const bad = run({ NEXT_PUBLIC_SUPABASE_ANON_KEY: marker });
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("Build/binding mismatch: NEXT_PUBLIC_SUPABASE_ANON_KEY");
      expect(bad.stderr).not.toContain(marker);
      expect(readFileSync(file, "utf8")).toBe(exported);
    } finally {
      expect(path.dirname(path.resolve(dir))).toBe(path.resolve(tmpdir()));
      expect(path.basename(dir)).toMatch(/^vm-public-build-settings-/);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
