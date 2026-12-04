// Every timed Worker (a wrangler*.toml with cron triggers) sends a heartbeat
// after a successful run, so a new timed job cannot ship without one. The
// heartbeat monitor alerts a person when the pings stop (docs/RUNBOOK.md,
// "Monitoring and Alerts").
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { parse } from "smol-toml";

const files = readdirSync(".");
const configs = files.filter((name) => /^wrangler(\..+)?\.toml$/.test(name));

/** The timed Workers today; a new one must be added here and send a heartbeat. */
const TIMED = [
  "wrangler.ops-jobs.toml",
  "wrangler.payment-cleanup.toml",
  "wrangler.retention-cleanup.toml",
  "wrangler.video-copies.toml",
];

/** Each block (top level or environment) with cron triggers, with its Worker name and file. */
function timedBlocks(config) {
  const blocks = [config, ...Object.values(config.env ?? {})];
  return blocks
    .filter((block) => (block?.triggers?.crons ?? []).length > 0)
    .map((block) => ({ name: block.name ?? config.name, main: block.main ?? config.main }));
}

/** verifymzansi-video-copies -> HEARTBEAT_URL_VIDEO_COPIES */
function heartbeatSecret(workerName) {
  return `HEARTBEAT_URL_${workerName
    .replace(/^verifymzansi-/, "")
    .replace(/-/g, "_")
    .toUpperCase()}`;
}

const withoutComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("no Wrangler JSON configs, which this guard would not read", () => {
  assert.deepEqual(
    files.filter((name) => /^wrangler.*\.jsonc?$/.test(name)),
    [],
    "convert the Wrangler JSON config to TOML or teach this guard to read it"
  );
});

test("finds exactly the known timed Workers", () => {
  const timed = configs.filter((name) => timedBlocks(parse(readFileSync(name, "utf8"))).length);
  assert.deepEqual(timed.sort(), [...TIMED].sort());
});

for (const file of configs) {
  test(`${file}: a timed Worker sends its own heartbeat`, () => {
    for (const { name, main } of timedBlocks(parse(readFileSync(file, "utf8")))) {
      assert.ok(name && main, `${file} has crons but no Worker name or main file`);
      const secret = heartbeatSecret(name);
      const source = withoutComments(readFileSync(main, "utf8"));
      assert.match(
        source,
        /import \{ sendHeartbeat \} from "\.\/heartbeat";/,
        `${file} has crons, but ${main} does not import sendHeartbeat`
      );
      assert.match(
        source,
        new RegExp(`await sendHeartbeat\\(\\s*"[a-z-]+",\\s*env\\.${secret}\\s*\\)`),
        `${file} has crons, but ${main} never sends its heartbeat with env.${secret}`
      );
    }
  });
}
