// Runs the fast checks CI runs, before a push (the husky pre-push hook calls
// it). Every check runs even when an earlier one fails; the summary names each
// failure and the exit code is 1 when any failed. No Docker, no build.
//
//   pnpm check:push
import { spawnSync } from "node:child_process";

const CHECKS = [
  "pnpm format:check",
  "pnpm lint",
  "pnpm typecheck",
  "pnpm knip",
  "pnpm jscpd:check",
  "pnpm depcruise",
  "pnpm quality:openapi-drift",
  "pnpm check:legacy-surface",
  "pnpm check:frontend-freeze",
  "pnpm cloudflare:staging:isolation --require-staging",
  "pnpm test:tooling",
  "node scripts/check-limits-register.mjs",
  "node scripts/check-foundation-error-reasons.mjs",
  "node scripts/check-foundation-update-order.mjs --base origin/main",
  "pnpm test:contract",
  "pnpm test:ci-config",
];

const env = { ...process.env, NODE_OPTIONS: "--max-old-space-size=6144" };
const results = [];
const started = Date.now();
for (const command of CHECKS) {
  process.stdout.write(`\n=== ${command}\n`);
  const start = Date.now();
  const { status } = spawnSync(command, { stdio: "inherit", shell: true, env });
  results.push({ command, ok: status === 0, seconds: Math.round((Date.now() - start) / 1000) });
}
const failed = results.filter((result) => !result.ok);
process.stdout.write("\ncheck:push summary\n");
for (const result of results)
  process.stdout.write(
    `  ${result.ok ? "PASS" : "FAIL"}  ${result.command} (${result.seconds}s)\n`
  );
process.stdout.write(
  `${failed.length ? `${failed.length} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)}s\n`
);
process.exit(failed.length ? 1 : 0);
