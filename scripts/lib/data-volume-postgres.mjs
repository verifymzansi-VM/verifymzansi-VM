// The real-Postgres mode of the data-volume test (scripts/data-volume-test.mjs
// --postgres): the throwaway, network-less Postgres 17 container of the SQL
// lint gate (scripts/lib/foundation-sql-lint.mjs) with the replayed schema,
// behind the small part of PGlite's interface the test uses (exec, query,
// close). Statements go through one long-lived psql session inside the
// container; a query's time is psql's own \timing (the server round trip on
// the container's socket), so the Docker pipe is not counted. Local only.
import { spawn } from "node:child_process";
import { applySteps, startLintDatabase } from "./foundation-sql-lint.mjs";
import { replaySteps } from "./foundation-replay.mjs";

const lit = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** One psql session in container `name`; run(sql) resolves { out, err }. */
function psqlSession(name) {
  const child = spawn(
    "docker",
    ["exec", "-i", name, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres"],
    { windowsHide: true }
  );
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  let out = "";
  let err = "";
  let waiting = null;
  let sequence = 0;
  const settle = () => {
    if (!waiting) return;
    const line = `${waiting.marker}\n`;
    const o = out.indexOf(line);
    const e = err.indexOf(line);
    if (o < 0 || e < 0) return;
    const result = { out: out.slice(0, o).replace(/\r/g, ""), err: err.slice(0, e) };
    out = out.slice(o + line.length);
    err = err.slice(e + line.length);
    const { resolve } = waiting;
    waiting = null;
    resolve(result);
  };
  child.stdout.on("data", (chunk) => {
    out += chunk;
    settle();
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
    settle();
  });
  child.stdin.write("\\timing on\n");
  return {
    run: (sql) =>
      new Promise((resolve) => {
        const marker = `@@vm-volume-${++sequence}`;
        waiting = { marker, resolve };
        child.stdin.write(`${sql}\n\\echo ${marker}\n\\warn ${marker}\n`);
      }),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

const TIME = /^Time: ([\d.]+) ms/;
const failed = (err) => /^(ERROR|FATAL):/m.test(err);

/**
 * Starts the lint container, replays the schema into it (through `through`
 * when given) and returns a PGlite-like { exec, query, close, notices }; with
 * `keep`, close() leaves the container running for explain by hand.
 */
export async function openPostgresDb({ through, keep = false, log = () => {} } = {}) {
  const database = await startLintDatabase({ log });
  let { steps } = replaySteps();
  if (through) {
    const last = steps.findIndex((step) => step.label === through);
    if (last < 0) throw new Error(`Unknown update ${through}`);
    steps = steps.slice(0, last + 1);
  }
  try {
    applySteps(database, steps);
  } catch (error) {
    database.stop();
    throw error;
  }
  const session = psqlSession(database.name);
  const settings = (
    await session.run(
      `select current_setting('server_version')||', shared_buffers '||current_setting('shared_buffers')||', work_mem '||current_setting('work_mem')||', jit '||current_setting('jit');`
    )
  ).out.split("\n")[0];
  let lastNotices = "";
  const exec = async (sql) => {
    const { out, err } = await session.run(sql);
    lastNotices = err;
    if (failed(err)) throw new Error(err.trim());
    return out;
  };
  const query = async (sql, params = []) => {
    let text = sql.trim().replace(/;+$/, "");
    for (let i = params.length; i >= 1; i -= 1)
      text = text.replaceAll(`$${i}`, `${lit(params[i - 1])}`);
    const out = await exec(`select coalesce(json_agg(t),'[]'::json) from (${text}) t;`);
    const lines = out.split("\n");
    const timeLine = lines.findLast((line) => TIME.test(line));
    const body = lines
      .filter((line) => !TIME.test(line))
      .join("\n")
      .trim();
    return {
      rows: JSON.parse(body || "[]"),
      ms: timeLine ? Number(TIME.exec(timeLine)[1]) : undefined,
    };
  };
  return {
    settings,
    exec,
    query,
    notices: () => lastNotices,
    close: async () => {
      session.close();
      if (keep) log(`Kept ${database.name}: docker exec -it ${database.name} psql -U postgres`);
      else database.stop();
    },
  };
}
