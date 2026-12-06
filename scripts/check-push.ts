// Runs the fast checks CI runs, before a push (the husky pre-push hook calls
// it). Every check runs even when an earlier one fails; the summary names each
// failure and the exit code is 1 when any failed. No Docker, no build.
//
//   pnpm check:push
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { killTree, pnpmInvocation } from "./lib/audit-runtime";

type Check = { run: string[]; minutes: number; install?: string };

// Each check is ["pnpm" | "node" | a program, ...arguments] with a time limit;
// nothing runs through a shell. A program that is not installed fails with its
// install hint, never passes silently.
export const CHECKS: Check[] = [
  { run: ["pnpm", "format:check"], minutes: 5 },
  { run: ["pnpm", "lint"], minutes: 10 },
  { run: ["pnpm", "typecheck"], minutes: 10 },
  { run: ["pnpm", "knip"], minutes: 5 },
  { run: ["pnpm", "jscpd:check"], minutes: 5 },
  { run: ["pnpm", "depcruise"], minutes: 5 },
  { run: ["pnpm", "quality:openapi-drift"], minutes: 5 },
  { run: ["pnpm", "check:legacy-surface"], minutes: 5 },
  { run: ["pnpm", "check:frontend-freeze"], minutes: 5 },
  { run: ["pnpm", "secret-scan:strict"], minutes: 5 },
  { run: ["pnpm", "licenses:check"], minutes: 5 },
  { run: ["pnpm", "cloudflare:staging:isolation", "--require-staging"], minutes: 5 },
  { run: ["pnpm", "test:tooling"], minutes: 15 },
  { run: ["node", "scripts/check-limits-register.mjs"], minutes: 5 },
  { run: ["node", "scripts/check-foundation-error-reasons.mjs"], minutes: 5 },
  // Fetches origin/main first, so the comparison and the scan below use the
  // current main.
  {
    run: ["node", "scripts/check-foundation-update-order.mjs", "--base", "origin/main", "--fetch"],
    minutes: 5,
  },
  // CI's "Secret scan (Gitleaks)" job: the commits this branch adds.
  {
    run: [
      "gitleaks",
      "git",
      "--no-banner",
      "--redact",
      "--config",
      ".gitleaks.toml",
      "--log-opts=--no-merges origin/main..HEAD",
    ],
    minutes: 5,
    install:
      "gitleaks is not installed, so this scan was skipped here; CI's Secret scan (Gitleaks) job runs it on the pull request. To run it locally too, install version 8.30.1 (the one CI uses): `winget install Gitleaks.Gitleaks` on Windows, `brew install gitleaks` on macOS, or a release from https://github.com/gitleaks/gitleaks/releases.",
  },
  // CI foundation-replay: the schema rebuild, its fingerprint and the
  // production record (fingerprint.json productionCheck).
  { run: ["pnpm", "db:foundation:replay"], minutes: 5 },
  { run: ["pnpm", "test:contract"], minutes: 10 },
  { run: ["pnpm", "test:ci-config"], minutes: 10 },
];

// Git exports GIT_DIR and friends to hooks and to the commands `git rebase
// --exec` and `git bisect run` start. A test that runs `git init` in a
// temporary folder would then re-initialise this repository instead. Run the
// checks as from a plain shell.
export function withoutGitLocalEnv(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const listed = spawnSync("git", ["rev-parse", "--local-env-vars"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10_000,
  });
  const names = new Set([
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_PREFIX",
    ...(listed.status === 0 ? listed.stdout.split(/\r?\n/).filter(Boolean) : []),
  ]);
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !names.has(name))
  ) as NodeJS.ProcessEnv;
}

export type Outcome = "PASS" | "FAIL" | "TIMED OUT" | "NOT INSTALLED";
let running: ChildProcess | undefined;

// Runs one check with its output shown live; past the limit it kills the
// check and everything it started.
export function runCheck(
  command: string,
  args: string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv
): Promise<Outcome> {
  return new Promise((resolve) => {
    let timedOut = false;
    let missing = false;
    const child = spawn(command, args, {
      stdio: "inherit",
      env,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    running = child;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    child.on("error", (error: NodeJS.ErrnoException) => {
      missing = error.code === "ENOENT";
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      running = undefined;
      // A check that cannot start, is killed or has no exit code counts as failed.
      resolve(
        timedOut
          ? "TIMED OUT"
          : missing
            ? "NOT INSTALLED"
            : code === 0 && signal === null
              ? "PASS"
              : "FAIL"
      );
    });
  });
}

async function main() {
  const env = { ...withoutGitLocalEnv(process.env), NODE_OPTIONS: "--max-old-space-size=6144" };
  // Ctrl+C also stops the running check (off Windows it has its own group).
  process.on("SIGINT", () => {
    if (running) killTree(running);
    process.exit(130);
  });
  const results: { label: string; outcome: Outcome; seconds: number; check: Check }[] = [];
  const started = Date.now();
  for (const check of CHECKS) {
    const [tool, ...args] = check.run;
    const label = check.run.join(" ");
    const [command, commandArgs] =
      tool === "pnpm" ? pnpmInvocation(args) : [tool === "node" ? process.execPath : tool, args];
    process.stdout.write(`\n=== ${label}\n`);
    const start = Date.now();
    const outcome = await runCheck(command, commandArgs, check.minutes * 60_000, env);
    if (outcome === "TIMED OUT")
      process.stdout.write(
        `\n${label} ran out of time (limit ${check.minutes} min) and was stopped.\n`
      );
    if (outcome === "NOT INSTALLED")
      process.stdout.write(`\n${check.install ?? `${tool} could not be started.`}\n`);
    results.push({ label, outcome, seconds: Math.round((Date.now() - start) / 1000), check });
  }
  // An optional program (one with an install note) that is missing does not
  // block the push: CI runs the same check.
  const failed = results.filter(
    ({ outcome, check }) => outcome !== "PASS" && !(outcome === "NOT INSTALLED" && check.install)
  );
  process.stdout.write("\ncheck:push summary\n");
  for (const { label, outcome, seconds, check } of results) {
    const note = outcome === "TIMED OUT" ? `, limit ${check.minutes} min` : "";
    process.stdout.write(`  ${outcome.padEnd(13)} ${label} (${seconds}s${note})\n`);
  }
  for (const { outcome, check } of results)
    if (outcome === "NOT INSTALLED" && check.install) process.stdout.write(`\n${check.install}\n`);
  process.stdout.write(
    `${failed.length ? `${failed.length} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)}s\n`
  );
  process.exit(failed.length ? 1 : 0);
}

// The tests import the helpers above without running every check.
if (process.env.CHECK_PUSH_IMPORT_ONLY !== "1") void main();
