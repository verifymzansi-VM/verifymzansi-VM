// Puts every deployed Worker back when a release fails (docs/RUNBOOK.md,
// "Rollback on Failure").
//
//   node scripts/release-rollback.mjs record  --target=production|staging
//   node scripts/release-rollback.mjs restore --target=production|staging
//
// record: before the first deploy step, reads the active version of every
// Worker the release deploys (`wrangler deployments status --json`, with the
// same --config/--env as its deploy step) and writes them to
// $RUNNER_TEMP/last-good-<target>.json. A Worker that has never been deployed
// is recorded as new. Any other unreadable or unexpected answer fails the step,
// so nothing deploys without a record (fail closed).
//
// restore: after a failed or cancelled release, for each Worker (the last
// deployed first) whose active version differs from the record, runs
// `wrangler rollback <recorded id> --message "Automatic rollback of <sha>" --yes`
// (a Worker that reads as unchanged is read once more, 5 s after the others are
// rolled back, and rolled back if it did change). It goes on when one Worker is
// refused. Once every rollback has run, it reads each rolled-back
// Worker's active version again to confirm it (up to 6 reads, 5 s apart, as
// Cloudflare's deployment list can lag behind a change). It writes a table to
// the step summary, then re-runs the health check, and always exits 1 so the
// run stays red and the failure alert reaches a person.
// Database updates are never undone: they only add pieces, so the earlier code
// works with the database the release left behind.
//
// Only version IDs read from Cloudflare in the record step, in the UUID form,
// are ever rolled back to, and every wrangler call is an argument list (no
// shell). Every call goes through an injectable runner, so the tests use a fake.
import { execFile, spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { activeVersionIds } from "./lib/cloudflare-deployment-bindings.mjs";

/**
 * Every Worker each release deploys before its health check, in deploy order,
 * with the selectors of its deploy step (env "" is the explicit top level).
 * src/__tests__/deployment-workflow.test.ts fails CI when deploy.yml deploys a
 * Worker that is not listed here, or this list names one it does not deploy.
 */
export const WORKERS = {
  production: [
    { name: "verifymzansi-site-monitor", config: "wrangler.site-monitor.toml" },
    { name: "verifymzansi-offload", config: "wrangler.offload.toml", env: "" },
    { name: "verifymzansi", config: "wrangler.toml", env: "production" },
    { name: "verifymzansi-rate-limiter", config: "wrangler.rate-limiter.toml", env: "" },
    { name: "verifymzansi-retention-cleanup", config: "wrangler.retention-cleanup.toml" },
    { name: "verifymzansi-payment-cleanup", config: "wrangler.payment-cleanup.toml" },
    { name: "verifymzansi-ops-jobs", config: "wrangler.ops-jobs.toml" },
    { name: "verifymzansi-media-playback", config: "wrangler.media-playback.toml" },
  ],
  staging: [
    { name: "verifymzansi-offload-staging", config: "wrangler.offload.toml", env: "staging" },
    { name: "verifymzansi-staging", config: "wrangler.toml", env: "staging" },
    {
      name: "verifymzansi-rate-limiter-staging",
      config: "wrangler.rate-limiter.toml",
      env: "staging",
    },
  ],
};

const VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NEVER_DEPLOYED = /has no deployments|does not exist on your account|\[code: 10007\]/i;

const selectors = (worker) => [
  "--config",
  worker.config,
  ...(worker.env === undefined ? [] : ["--env", worker.env]),
];

export const recordFile = (target, dir = process.env.RUNNER_TEMP || os.tmpdir()) =>
  path.join(dir, `last-good-${target}.json`);

// A short reason from wrangler's output, without colour codes: its last
// "[ERROR]" line, or else its last line (stderr comes last).
function reason(result) {
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const error = lines.findLast((line) => line.includes("[ERROR]"));
  return (error ?? lines.at(-1) ?? `exit code ${result.code}`).slice(0, 200);
}

/** The Worker's single active version ID, or null when it was never deployed. */
async function readActive(worker, run) {
  const result = await run(["deployments", "status", "--json", ...selectors(worker)]);
  if (result.code !== 0) {
    if (NEVER_DEPLOYED.test(`${result.stderr}\n${result.stdout}`)) return null;
    throw new Error(`could not read its active version (${reason(result)})`);
  }
  let ids;
  try {
    ids = activeVersionIds([JSON.parse(result.stdout)]);
  } catch {
    throw new Error("its active deployment could not be read");
  }
  if (ids.length !== 1) throw new Error(`its traffic is split over ${ids.length} versions`);
  if (!VERSION_ID.test(ids[0])) throw new Error("its active version ID has an unexpected form");
  return ids[0];
}

/** Reads and writes the record; returns the exit code. */
export async function record(target, io) {
  const workers = {};
  const problems = [];
  for (const worker of WORKERS[target]) {
    try {
      workers[worker.name] = await readActive(worker, io.run);
      io.log(
        workers[worker.name]
          ? `${worker.name}: live version ${workers[worker.name]}`
          : `${worker.name}: not deployed yet (a new Worker; nothing earlier to return to)`
      );
    } catch (error) {
      problems.push(`${worker.name}: ${error.message}`);
    }
  }
  if (problems.length > 0) {
    io.log(
      `::error title=Live versions not recorded::Nothing was deployed, because a failed release could not be rolled back without a record. ${problems.join("; ")}`
    );
    return 1;
  }
  io.writeFile(io.file, `${JSON.stringify({ target, workers }, null, 2)}\n`);
  io.log(`Recorded the live version of ${WORKERS[target].length} Workers in ${io.file}.`);
  return 0;
}

// The record exactly as written by `record`, or a reason it cannot be trusted.
function readRecord(target, io) {
  let parsed;
  try {
    parsed = JSON.parse(io.readFile(io.file));
  } catch {
    return { problem: "there is no readable record of the versions live before the release" };
  }
  if (parsed?.target !== target) return { problem: `the record is not for ${target}` };
  for (const worker of WORKERS[target]) {
    const id = parsed.workers?.[worker.name];
    if (id !== null && !(typeof id === "string" && VERSION_ID.test(id)))
      return { problem: `the record has no valid version for ${worker.name}` };
  }
  return { workers: parsed.workers };
}

const MANUAL = "docs/RUNBOOK.md, 'Manual rollback (all Workers)'";
/** Reads of a Worker's active version after its rollback, CONFIRM_WAIT_MS
 * apart, before a version that has not changed is reported. */
export const CONFIRM_READS = 6;
export const CONFIRM_WAIT_MS = 5_000;

/** Rolls back every changed Worker; always returns 1 (the release failed). */
export async function restore(target, io) {
  const sha = /^[0-9a-f]{40}$/.test(io.sha ?? "") ? io.sha : "a failed release";
  const saved = readRecord(target, io);
  if (saved.problem) {
    io.log(
      `::error title=Nothing rolled back::Nothing was rolled back: ${saved.problem}. Follow ${MANUAL}.`
    );
    io.summary(`**Release failed; nothing rolled back** (${saved.problem}). Follow ${MANUAL}.`);
    return 1;
  }
  // Cloudflare's deployment list can name the replaced version for a few
  // seconds after a change: a Worker deployed just before the failure can still
  // read as its recorded version, and a Worker just rolled back can still read
  // as the failed one. So a Worker that reads as unchanged is read once more
  // after the changed ones are rolled back, and every rollback runs before any
  // is confirmed, so a lagging list never delays another Worker's rollback.
  const rows = [];
  const confirming = [];
  const recheck = [];
  const message = `Automatic rollback of ${sha}`;
  const readInto = async (worker, row) => {
    try {
      return { current: await readActive(worker, io.run) };
    } catch (error) {
      row.result = `not rolled back: ${error.message}`;
      row.problem = `${worker.name} (${error.message})`;
      return null;
    }
  };
  const rollBack = async (worker, row, goal, current) => {
    row.from = current ?? "(none)";
    if (current === goal) {
      row.result = "unchanged";
      return;
    }
    if (goal === null) {
      row.result = "left in place: new in this release, no earlier version";
      return;
    }
    const result = await io.run([
      "rollback",
      goal,
      "--message",
      message,
      "--yes",
      ...selectors(worker),
    ]);
    if (result.code !== 0) {
      row.result = `refused: ${reason(result)}`;
      row.problem = `${worker.name} (refused: ${reason(result)})`;
      return;
    }
    confirming.push({ worker, goal, row, result });
  };
  for (const worker of [...WORKERS[target]].reverse()) {
    const goal = saved.workers[worker.name];
    const row = { name: worker.name, from: "?", to: goal ?? "(new)", result: "", problem: "" };
    rows.push(row);
    const read = await readInto(worker, row);
    if (!read) continue;
    if (read.current === goal) recheck.push({ worker, goal, row });
    else await rollBack(worker, row, goal, read.current);
  }
  if (recheck.length > 0) await io.sleep(CONFIRM_WAIT_MS);
  for (const { worker, goal, row } of recheck) {
    const read = await readInto(worker, row);
    if (read) await rollBack(worker, row, goal, read.current);
  }
  let rolledBack = 0;
  for (const { worker, goal, row, result } of confirming) {
    let after;
    for (let read = 1; read <= CONFIRM_READS; read++) {
      try {
        after = await readActive(worker, io.run);
      } catch (error) {
        after = `unknown (${error.message})`;
      }
      if (after === goal || read === CONFIRM_READS) break;
      await io.sleep(CONFIRM_WAIT_MS);
    }
    if (after !== goal) {
      row.result = `rollback did not take effect (live: ${after})`;
      row.problem = `${worker.name} (still on ${after})`;
      continue;
    }
    rolledBack++;
    row.result = "rolled back";
    // In CI wrangler confirms by itself when the Worker's secrets changed since
    // the recorded version, which puts the older secret values back.
    if (/secrets have changed/i.test(`${result.stdout}\n${result.stderr}`)) {
      row.result = "rolled back; older secret values restored, check them";
      row.problem = `${worker.name} (older secret values restored: RUNBOOK step 4)`;
    }
  }
  const problems = rows.flatMap((row) => (row.problem ? [row.problem] : []));

  // The table and the rollback result are written before the health re-check,
  // which can take minutes: a cancelled run stops this step soon after.
  io.summary(`### Automatic rollback (${target})`);
  io.summary("");
  io.summary("| Worker | Live after the failed release | Rolled back to | Result |");
  io.summary("| --- | --- | --- | --- |");
  const cell = (text) => String(text).replaceAll("|", "\\|");
  for (const row of rows)
    io.summary(`| ${row.name} | ${cell(row.from)} | ${row.to} | ${cell(row.result)} |`);
  io.summary("");
  io.summary(
    "Database updates are not undone: the database stays ahead of the restored code, which works with it because updates only add pieces."
  );
  if (problems.length > 0)
    io.log(
      `::error title=Partial rollback::Partial rollback: follow ${MANUAL} for ${problems.join("; ")}.`
    );
  else if (rolledBack === 0)
    io.log(
      "::error title=Release failed::No Worker had changed, so nothing was rolled back. Fix or revert the pull request."
    );
  else
    io.log(
      `::error title=Release rolled back::${rolledBack} Worker(s) are back on the versions live before this release. Revert the pull request; re-run Deploy only after the revert is green.`
    );

  if (rolledBack > 0) await io.sleep(30_000);
  let healthy = false;
  try {
    healthy = await io.checkHealth();
  } catch {
    // A health check that cannot finish is not a pass.
  }
  io.summary("");
  io.summary(`Health after the rollback: **${healthy ? "healthy" : "still failing"}**.`);
  if (!healthy)
    io.log(
      "::error title=Still unhealthy after rollback::The health check still fails after the rollback; the cause may not be the code (see docs/RUNBOOK.md, 'When an alert arrives')."
    );
  return 1;
}

const require = createRequire(import.meta.url);

/** Runs wrangler with an argument list (never a shell) and collects its output. */
export function wranglerRunner(execFileImpl = execFile) {
  const entry = path.join(
    path.dirname(require.resolve("wrangler/package.json")),
    "bin/wrangler.js"
  );
  return (args) =>
    new Promise((resolve) => {
      execFileImpl(
        process.execPath,
        [entry, ...args],
        { shell: false, windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) =>
          resolve({
            code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
          })
      );
    });
}

// Production re-runs the post-deploy readiness check; staging asks for its home
// page, as the staging deploy does (its health check reports "degraded" there
// by design).
async function defaultCheckHealth(target) {
  if (target === "staging") {
    for (let attempt = 1; attempt <= 6; attempt++) {
      const status = await fetch(new URL("/", process.env.STAGING_URL), {
        signal: AbortSignal.timeout(15_000),
      }).then(
        (response) => response.status,
        () => 0
      );
      if (status === 200) return true;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    return false;
  }
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/check-deployment-health.ts"],
      { stdio: "inherit", shell: false }
    );
    child.on("close", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command] = process.argv.slice(2);
  const target = process.argv.find((arg) => arg.startsWith("--target="))?.slice(9);
  if (!["record", "restore"].includes(command) || !(target in WORKERS)) {
    console.error(
      "Usage: node scripts/release-rollback.mjs record|restore --target=production|staging"
    );
    process.exit(2);
  }
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  const io = {
    run: wranglerRunner(),
    file: recordFile(target),
    sha: process.env.DEPLOY_TARGET_SHA,
    log: (line) => console.log(line),
    summary: (line) => {
      if (summaryFile) appendFileSync(summaryFile, `${line}\n`);
    },
    readFile: (file) => readFileSync(file, "utf8"),
    writeFile: (file, text) => writeFileSync(file, text),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    checkHealth: () => defaultCheckHealth(target),
  };
  process.exitCode = await (command === "record" ? record(target, io) : restore(target, io));
}
