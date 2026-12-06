import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import type * as CheckPush from "./check-push";

// Importing check-push runs every check unless told not to.
let CHECKS: typeof CheckPush.CHECKS;
let runCheck: typeof CheckPush.runCheck;
let withoutGitLocalEnv: typeof CheckPush.withoutGitLocalEnv;
before(async () => {
  process.env.CHECK_PUSH_IMPORT_ONLY = "1";
  ({ CHECKS, runCheck, withoutGitLocalEnv } = await import("./check-push"));
});

test("check:push runs CI's secret scans, licence check and replay, each with a time limit", () => {
  const labels = CHECKS.map((check) => check.run.join(" "));
  for (const expected of [
    "pnpm secret-scan:strict",
    "pnpm licenses:check",
    "pnpm db:foundation:replay",
    "node scripts/check-foundation-update-order.mjs --base origin/main --fetch",
  ])
    assert.ok(labels.includes(expected), expected);
  const gitleaks = CHECKS.find((check) => check.run[0] === "gitleaks");
  assert.ok(gitleaks?.run.includes("--log-opts=--no-merges origin/main..HEAD"));
  assert.match(gitleaks?.install ?? "", /not installed.*winget install Gitleaks\.Gitleaks/);
  // The scan compares with the main the update-order check just fetched.
  assert.ok(
    labels.indexOf(gitleaks!.run.join(" ")) > labels.findIndex((l) => l.includes("--fetch"))
  );
  for (const check of CHECKS)
    assert.ok(check.minutes > 0 && check.minutes <= 15, check.run.join(" "));
});

test("a check past its limit is stopped and reported as timed out; a missing program as not installed", async () => {
  const started = Date.now();
  const slow = await runCheck(
    process.execPath,
    ["-e", "setTimeout(() => {}, 60000)"],
    500,
    process.env
  );
  assert.equal(slow, "TIMED OUT");
  assert.ok(Date.now() - started < 20_000);
  assert.equal(await runCheck("vm-no-such-program", [], 5_000, process.env), "NOT INSTALLED");
  assert.equal(
    await runCheck(process.execPath, ["-e", "process.exit(3)"], 5_000, process.env),
    "FAIL"
  );
  assert.equal(await runCheck(process.execPath, ["-e", ""], 5_000, process.env), "PASS");
});

test("the checks run without git's repository variables (hooks, rebase --exec, bisect run)", () => {
  const env = withoutGitLocalEnv({
    PATH: "keep",
    GIT_DIR: "x",
    GIT_WORK_TREE: "x",
    GIT_INDEX_FILE: "x",
    GIT_OBJECT_DIRECTORY: "x",
    GIT_PREFIX: "x",
  });
  assert.deepEqual(env, { PATH: "keep" });
});

test("prepare points core.hooksPath at the main checkout's hooks, also from a work folder", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vm-hooks-"));
  const main = path.join(dir, "main");
  const env = withoutGitLocalEnv(process.env);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=probe", "-c", "user.email=probe@example.invalid", ...args],
      {
        cwd,
        env,
        encoding: "utf8",
        windowsHide: true,
      }
    ).trim();
  try {
    mkdirSync(path.join(main, ".husky"), { recursive: true });
    writeFileSync(path.join(main, ".husky", "pre-push"), "exit 0\n");
    git(main, "init", "-q");
    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "base");
    git(main, "worktree", "add", "-q", path.join(dir, "work"));
    execFileSync(process.execPath, [path.resolve("scripts/install-git-hooks.mjs")], {
      cwd: path.join(dir, "work"),
      env: { ...env, HUSKY: "" },
      windowsHide: true,
      stdio: "ignore",
    });
    const hooksPath = git(path.join(dir, "work"), "config", "core.hooksPath");
    // Windows can give the same temporary folder a short and a long name.
    assert.equal(
      realpathSync.native(hooksPath),
      realpathSync.native(path.join(main, ".husky", "_"))
    );
    assert.ok(path.isAbsolute(hooksPath));
    assert.ok(existsSync(path.join(main, ".husky", "_", "pre-push")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
