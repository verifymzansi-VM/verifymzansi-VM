// Read-only release check of the hosted project's sign-in settings.
//
//   pnpm auth:settings:check
//
// Reads the live Auth configuration with the Supabase Management API (one GET
// of /v1/projects/{ref}/config/auth) and compares the fields listed in
// supabase/auth-settings.expected.json. It never changes a setting.
//
// - SUPABASE_ACCESS_TOKEN unset: a warning and "not checked" in the step
//   summary, exit 0, so releases work before the owner adds the secret.
// - Every listed field matches: exit 0.
// - A field differs, or the live answer lacks a listed field (a wrong name in
//   the expected file): exit 1, naming each field. Only field names and the
//   expected values (already public in the expected file) are printed, never a
//   live value, so nothing the live answer holds can reach the log.
// - The API cannot be read (a refused token, a network error or a 5xx answer
//   after 3 tries): exit 1, with the HTTP status only.
//
// It runs in Deploy after the rollback step, so a settings difference never
// rolls back code: fix the setting in the dashboard (docs/RUNBOOK.md, "Live
// sign-in settings check").
import { appendFileSync, readFileSync } from "node:fs";
import { fetchManagementApi } from "./lib/supabase-management";

export const EXPECTED_FILE = "supabase/auth-settings.expected.json";
// Field names that hold or may hold a secret are never compared or printed.
const SECRET_FIELD = /secret|(^|_)(pass|key|token)$/i;

type Value = string | number | boolean;
export type Expected = { projectRef: string; settings: Record<string, Value> };
type LiveConfig = Record<string, unknown>;

/** Parses and validates the expected-settings file; throws on anything unusual. */
export function parseExpected(text: string): Expected {
  const parsed = JSON.parse(text) as { project_ref?: unknown; settings?: unknown };
  const projectRef = parsed.project_ref;
  if (typeof projectRef !== "string" || !/^[a-z]{20}$/.test(projectRef))
    throw new Error(`${EXPECTED_FILE}: project_ref must be a 20-letter project reference`);
  const settings = parsed.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error(`${EXPECTED_FILE}: settings must be an object`);
  const entries = Object.entries(settings as Record<string, unknown>);
  if (entries.length === 0) throw new Error(`${EXPECTED_FILE}: settings is empty`);
  for (const [field, value] of entries) {
    if (SECRET_FIELD.test(field))
      throw new Error(`${EXPECTED_FILE}: ${field} may hold a secret and is never checked`);
    if (!["string", "number", "boolean"].includes(typeof value))
      throw new Error(`${EXPECTED_FILE}: ${field} must be a string, number or boolean`);
  }
  return { projectRef, settings: settings as Record<string, Value> };
}

// The API answers some numbers as strings (smtp_port) and leaves unset text
// fields null; the redirect list is a comma-separated set.
function normalise(field: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  if (field === "uri_allow_list")
    return text
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .sort()
      .join(",");
  return text;
}

/** The listed fields that differ, and those the live answer does not have. */
export function compareSettings(expected: Record<string, Value>, live: LiveConfig) {
  const differing: string[] = [];
  const missing: string[] = [];
  for (const [field, value] of Object.entries(expected)) {
    if (!Object.hasOwn(live, field)) missing.push(field);
    else if (normalise(field, value) !== normalise(field, live[field])) differing.push(field);
  }
  return { differing, missing };
}

type Io = {
  env: Record<string, string | undefined>;
  readExpected: () => string;
  readConfig: (token: string, projectRef: string) => Promise<unknown>;
  log: (line: string) => void;
  summary: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
};

const defaultReadConfig = (token: string, projectRef: string) =>
  // GET only: no method, no body.
  fetchManagementApi<unknown>(token, `/projects/${projectRef}/config/auth`);

// Retried only for network errors and 5xx answers; a refused token is final.
async function readLive(io: Io, token: string, projectRef: string) {
  let last = "no answer";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return { config: await io.readConfig(token, projectRef) };
    } catch (error) {
      const status = /\((\d{3})\)/.exec(error instanceof Error ? error.message : "")?.[1];
      last = status ? `HTTP ${status}` : error instanceof Error ? error.name : "error";
      if (status && Number(status) < 500) return { problem: last, refused: true };
    }
    if (attempt < 3) await io.sleep(5000);
  }
  return { problem: last, refused: false };
}

/** Runs the check and returns its exit code. */
export async function runAuthSettingsCheck(io: Io): Promise<number> {
  const expected = parseExpected(io.readExpected());
  const token = (io.env.SUPABASE_ACCESS_TOKEN ?? "").trim();
  if (!token) {
    io.log(
      "::warning title=Sign-in settings not checked::SUPABASE_ACCESS_TOKEN is not set in the production environment, so the live sign-in settings were not compared with supabase/auth-settings.expected.json (docs/RUNBOOK.md, 'Live sign-in settings check')."
    );
    io.summary(
      "**Sign-in settings: not checked.** Add the production secret SUPABASE_ACCESS_TOKEN to compare them on each release."
    );
    return 0;
  }
  if (/\s/.test(token)) {
    io.log("::error title=Sign-in settings not checked::SUPABASE_ACCESS_TOKEN contains spaces.");
    return 1;
  }
  const answer = await readLive(io, token, expected.projectRef);
  if ("problem" in answer) {
    const hint = answer.refused
      ? " Check that SUPABASE_ACCESS_TOKEN is a current Supabase access token with access to the project."
      : " Supabase did not answer; re-run the job later.";
    io.log(
      `::error title=Sign-in settings not checked::The Management API answered ${answer.problem}.${hint}`
    );
    io.summary(`**Sign-in settings: not checked** (${answer.problem}).`);
    return 1;
  }
  const live = answer.config;
  if (!live || typeof live !== "object" || Array.isArray(live)) {
    io.log("::error title=Sign-in settings not checked::The live answer is not a settings object.");
    return 1;
  }
  const { differing, missing } = compareSettings(expected.settings, live as LiveConfig);
  const checked = Object.keys(expected.settings).length;
  if (differing.length === 0 && missing.length === 0) {
    io.log(`All ${checked} listed sign-in settings match the live project.`);
    io.summary(`**Sign-in settings:** all ${checked} listed settings match.`);
    return 0;
  }
  io.summary("**Sign-in settings differ from supabase/auth-settings.expected.json**");
  io.summary("");
  io.summary("| Setting | Expected | Problem |");
  io.summary("| --- | --- | --- |");
  for (const field of differing) {
    const want = JSON.stringify(expected.settings[field]);
    io.log(
      `::error title=Sign-in setting differs::${field}: expected ${want}; the live value differs.`
    );
    io.summary(`| \`${field}\` | \`${want}\` | live value differs |`);
  }
  for (const field of missing) {
    io.log(
      `::error title=Sign-in setting not found::${field} is not in the live answer: the name in ${EXPECTED_FILE} may be wrong.`
    );
    io.summary(
      `| \`${field}\` | \`${JSON.stringify(expected.settings[field])}\` | not in the live answer |`
    );
  }
  return 1;
}

export { defaultReadConfig };

if (/check-auth-settings\.ts$/.test(process.argv[1]?.replace(/\\/g, "/") ?? "")) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  runAuthSettingsCheck({
    env: process.env,
    readExpected: () => readFileSync(EXPECTED_FILE, "utf8"),
    readConfig: defaultReadConfig,
    log: (line) => console.log(line),
    summary: (line) => {
      if (summaryFile) appendFileSync(summaryFile, `${line}\n`);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      // Only the message: an unexpected error never carries the token.
      console.log(
        `::error title=Sign-in settings check crashed::${error instanceof Error ? error.message : "unknown error"}`
      );
      process.exitCode = 1;
    }
  );
}
