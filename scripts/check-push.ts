// Runs the fast checks CI runs, before a push (the husky pre-push hook calls
// it). Every check runs even when an earlier one fails; the summary names each
// failure and the exit code is 1 when any failed. No Docker, no build.
//
//   pnpm check:push
import { spawnSync } from "node:child_process";
import { pnpmInvocation } from "./lib/audit-runtime";

// Each check is ["pnpm" | "node", ...arguments]; nothing runs through a shell.
const CHECKS = [
  ["pnpm", "format:check"],
  ["pnpm", "lint"],
  ["pnpm", "typecheck"],
  ["pnpm", "knip"],
  ["pnpm", "jscpd:check"],
  ["pnpm", "depcruise"],
  ["pnpm", "quality:openapi-drift"],
  ["pnpm", "check:legacy-surface"],
  ["pnpm", "check:frontend-freeze"],
  ["pnpm", "cloudflare:staging:isolation", "--require-staging"],
  ["pnpm", "test:tooling"],
  ["node", "scripts/check-limits-register.mjs"],
  ["node", "scripts/check-foundation-error-reasons.mjs"],
  ["node", "scripts/check-foundation-update-order.mjs", "--base", "origin/main"],
  ["pnpm", "test:contract"],
  ["pnpm", "test:ci-config"],
];

const env = { ...process.env, NODE_OPTIONS: "--max-old-space-size=6144" };
const results: { label: string; ok: boolean; seconds: number }[] = [];
const started = Date.now();
for (const [tool, ...args] of CHECKS) {
  const label = [tool, ...args].join(" ");
  const [command, commandArgs] = tool === "node" ? [process.execPath, args] : pnpmInvocation(args);
  process.stdout.write(`\n=== ${label}\n`);
  const start = Date.now();
  // A check that cannot start, is killed or has no exit code counts as failed.
  const result = spawnSync(command, commandArgs, { stdio: "inherit", env, windowsHide: true });
  const ok = !result.error && result.signal === null && result.status === 0;
  results.push({ label, ok, seconds: Math.round((Date.now() - start) / 1000) });
}
const failed = results.filter((result) => !result.ok);
process.stdout.write("\ncheck:push summary\n");
for (const result of results)
  process.stdout.write(`  ${result.ok ? "PASS" : "FAIL"}  ${result.label} (${result.seconds}s)\n`);
process.stdout.write(
  `${failed.length ? `${failed.length} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)}s\n`
);
process.exit(failed.length ? 1 : 0);
