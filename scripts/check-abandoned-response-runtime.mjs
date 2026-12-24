import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import { createTestHarness } from "wrangler";

// When a client leaves before a page is fully sent, the site Worker must stop
// writing it. Without the disconnect signal (enable_request_signal) the writer
// waits forever and Cloudflare logs "your Worker's code had hung".
const config = parse(await readFile("wrangler.toml", "utf8"));
const sandbox = await mkdtemp(path.join(tmpdir(), "vm-abandoned-response-"));
const worker = (name, extra) => ({
  config: {
    name: `vm-abandoned-response-${name}`,
    main: path.resolve(`scripts/fixtures/abandoned-response-${name}.mjs`),
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    ...extra,
  },
});
const server = createTestHarness({
  root: sandbox,
  workers: [
    worker("client", { services: [{ binding: "APP", service: "vm-abandoned-response-app" }] }),
    worker("app"),
  ],
});
try {
  await server.listen();
  const visits = await (await server.fetch("https://fixture.invalid/")).json();
  assert.equal(visits.whole, 40 * 8192, "A client that stays gets the whole page");
  const expected = ["left-at-once", "left-midway", "whole"];
  let finished = [];
  for (const deadline = Date.now() + 5000; Date.now() < deadline;) {
    finished = await (await server.fetch("https://fixture.invalid/finished")).json();
    if (finished.length === expected.length) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(finished.sort(), expected, "Every page must finish, also when its client left");
  console.log("Abandoned response workerd PASS: pages stop when their client leaves early.");
} finally {
  await server.close();
  assert.equal(path.dirname(path.resolve(sandbox)), path.resolve(tmpdir()));
  assert.ok(path.basename(sandbox).startsWith("vm-abandoned-response-"));
  await rm(sandbox, { recursive: true });
}
