// Every timed Worker (a wrangler*.toml with cron triggers) sends a heartbeat
// after a successful run, so a new timed job cannot ship without one. The
// heartbeat monitor alerts a person when the pings stop (docs/RUNBOOK.md,
// "Monitoring and Alerts").
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { parse } from "smol-toml";

const configs = readdirSync(".").filter((name) => /^wrangler(\..+)?\.toml$/.test(name));

/** Whether the config (or any of its environments) has cron triggers. */
function hasCrons(config) {
  const blocks = [config, ...Object.values(config.env ?? {})];
  return blocks.some((block) => (block?.triggers?.crons ?? []).length > 0);
}

test("finds the timed Workers", () => {
  const timed = configs.filter((name) => hasCrons(parse(readFileSync(name, "utf8"))));
  assert.ok(timed.includes("wrangler.video-copies.toml"), "no timed Workers found");
});

for (const name of configs) {
  test(`${name}: a timed Worker sends a heartbeat`, () => {
    const config = parse(readFileSync(name, "utf8"));
    if (!hasCrons(config)) return;
    assert.ok(config.main, `${name} has crons but no main Worker file`);
    const source = readFileSync(config.main, "utf8");
    assert.match(
      source,
      /import \{ sendHeartbeat \} from "\.\/heartbeat";/,
      `${name} has crons, but ${config.main} does not import sendHeartbeat`
    );
    assert.match(
      source,
      /await sendHeartbeat\(\s*"[a-z-]+",\s*env\.HEARTBEAT_URL_[A-Z_]+\s*\)/,
      `${name} has crons, but ${config.main} never sends its heartbeat`
    );
  });
}
