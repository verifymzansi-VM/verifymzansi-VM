// Offline tests for scripts/check-auth-settings.ts, the release check of the
// hosted sign-in settings. The Management API is replaced by a fake; nothing
// leaves this machine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parse as parseToml } from "smol-toml";
import {
  EXPECTED_FILE,
  compareSettings,
  defaultReadConfig,
  parseExpected,
  runAuthSettingsCheck,
} from "./check-auth-settings";
import { PASSWORD_MIN_LENGTH } from "../src/lib/validations/shared";

const TOKEN = "sbp_syntheticTokenThatMustNeverBePrinted0001";
const LIVE_MARKER = "live-value-that-must-never-be-printed";
const expectedText = readFileSync(EXPECTED_FILE, "utf8");
const expected = parseExpected(expectedText);
// A live answer equal to the expected file, plus fields the check ignores.
const matchingLive = () => ({
  ...expected.settings,
  smtp_port: String(expected.settings.smtp_port),
  smtp_pass: LIVE_MARKER,
  security_captcha_secret: LIVE_MARKER,
  disable_signup: true,
});

async function run(
  options: {
    token?: string;
    readConfig?: (token: string, ref: string) => Promise<unknown>;
  } = {}
) {
  const out: string[] = [];
  const summary: string[] = [];
  const calls: { token: string; ref: string }[] = [];
  const sleeps: number[] = [];
  const code = await runAuthSettingsCheck({
    env: { SUPABASE_ACCESS_TOKEN: "token" in options ? options.token : TOKEN },
    readExpected: () => expectedText,
    readConfig: async (token, ref) => {
      calls.push({ token, ref });
      return (options.readConfig ?? (async () => matchingLive()))(token, ref);
    },
    log: (line) => out.push(line),
    summary: (line) => summary.push(line),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  const text = [...out, ...summary].join("\n");
  // Whatever happened, no token or live value reached the log or summary.
  assert.ok(!text.includes(TOKEN), "token printed");
  assert.ok(!text.includes(LIVE_MARKER), "live value printed");
  return { code, out, summary, text, calls, sleeps };
}

describe("check-auth-settings", () => {
  it("passes when every listed setting matches (numbers as strings, null text as empty)", async () => {
    const result = await run({
      readConfig: async () => ({ ...matchingLive(), password_required_characters: null }),
    });
    assert.equal(result.code, 0);
    assert.deepEqual(result.calls, [{ token: TOKEN, ref: "gntzjtuncsyefujajmjy" }]);
    assert.match(result.text, /all \d+ listed settings match/);
  });

  it("fails and names each differing setting without printing the live value", async () => {
    const result = await run({
      readConfig: async () => ({
        ...matchingLive(),
        site_url: LIVE_MARKER,
        password_min_length: 8,
        mailer_autoconfirm: true,
      }),
    });
    assert.equal(result.code, 1);
    for (const field of ["site_url", "password_min_length", "mailer_autoconfirm"])
      assert.match(result.text, new RegExp(`::error title=Sign-in setting differs::${field}:`));
    assert.match(result.text, /password_min_length: expected 12; the live value differs/);
    assert.ok(!result.text.includes(": expected 8"));
    assert.equal(result.out.filter((line) => line.startsWith("::error")).length, 3);
  });

  it("reports 'not checked' and passes when the token is missing, without calling the API", async () => {
    for (const token of [undefined, "", "   "]) {
      const result = await run({ token });
      assert.equal(result.code, 0);
      assert.equal(result.calls.length, 0);
      assert.match(result.text, /::warning title=Sign-in settings not checked::/);
      assert.match(result.summary.join("\n"), /not checked/);
    }
  });

  it("fails with the status only when the API refuses the token, without retrying", async () => {
    const result = await run({
      readConfig: async () => {
        throw new Error(
          "Supabase Management API /projects/gntzjtuncsyefujajmjy/config/auth failed (401)"
        );
      },
    });
    assert.equal(result.code, 1);
    assert.equal(result.calls.length, 1);
    assert.match(result.text, /answered HTTP 401/);
  });

  it("retries a 5xx answer or network error three times, then fails as not checked", async () => {
    for (const failure of [
      new Error("Supabase Management API /projects/x/config/auth failed (503)"),
      new TypeError(`fetch failed ${LIVE_MARKER}`),
    ]) {
      const result = await run({
        readConfig: async () => {
          throw failure;
        },
      });
      assert.equal(result.code, 1);
      assert.equal(result.calls.length, 3);
      assert.deepEqual(result.sleeps, [5000, 5000]);
      assert.match(result.text, /Sign-in settings not checked/);
    }
  });

  it("recovers when a retry answers", async () => {
    let tries = 0;
    const result = await run({
      readConfig: async () => {
        if (++tries === 1) throw new Error("Supabase Management API /x failed (502)");
        return matchingLive();
      },
    });
    assert.equal(result.code, 0);
    assert.equal(result.calls.length, 2);
  });

  it("fails with a clear message when the live answer lacks a listed field", async () => {
    const live: Record<string, unknown> = matchingLive();
    delete live.security_update_password_require_current_password;
    const result = await run({ readConfig: async () => live });
    assert.equal(result.code, 1);
    assert.match(
      result.text,
      /security_update_password_require_current_password is not in the live answer: the name in supabase\/auth-settings.expected.json may be wrong/
    );
  });

  it("fails on a live answer that is not a settings object", async () => {
    for (const answer of [null, [], "text"]) {
      const result = await run({ readConfig: async () => answer });
      assert.equal(result.code, 1);
    }
  });

  it("compares the redirect list as a set and ignores fields it does not list", () => {
    assert.deepEqual(
      compareSettings(
        { uri_allow_list: "https://a.example/**,https://b.example/**" },
        { uri_allow_list: " https://b.example/** , https://a.example/**", extra: 1 }
      ),
      { differing: [], missing: [] }
    );
  });

  it("refuses an expected file that lists a secret or an odd value", () => {
    const withField = (field: string, value: unknown) =>
      JSON.stringify({ project_ref: "gntzjtuncsyefujajmjy", settings: { [field]: value } });
    for (const field of ["smtp_pass", "security_captcha_secret", "hook_secret", "api_key"])
      assert.throws(() => parseExpected(withField(field, "x")), /may hold a secret/);
    assert.throws(() => parseExpected(withField("site_url", { nested: true })), /string, number/);
    assert.throws(
      () => parseExpected(JSON.stringify({ project_ref: "x;rm -rf", settings: { a: 1 } })),
      /project_ref/
    );
  });

  it("keeps the password length and project in step with the website and wrangler.toml", () => {
    assert.equal(expected.settings.password_min_length, PASSWORD_MIN_LENGTH);
    const wrangler = parseToml(readFileSync("wrangler.toml", "utf8")) as {
      env: { production: { vars: Record<string, string> } };
    };
    assert.equal(expected.projectRef, wrangler.env.production.vars.FOUNDATION_PROJECT_REF);
    // The project is on Supabase Pro: leaked-password protection and session limits are on.
    assert.equal(expected.settings.password_hibp_enabled, true);
    assert.equal(expected.settings.sessions_timebox, 2160);
    assert.equal(expected.settings.sessions_inactivity_timeout, 720);
    assert.ok(!("disable_signup" in expected.settings));
  });

  it("reads the live settings with one GET to the project's auth config", async () => {
    const original = globalThis.fetch;
    const seen: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
      seen.push({
        url: String(input),
        method: init.method ?? "GET",
        auth: new Headers(init.headers).get("Authorization"),
        body: init.body,
      });
      return Response.json({ site_url: "https://verifymzansi.com" });
    }) as typeof fetch;
    try {
      await defaultReadConfig(TOKEN, "gntzjtuncsyefujajmjy");
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(seen, [
      {
        url: "https://api.supabase.com/v1/projects/gntzjtuncsyefujajmjy/config/auth",
        method: "GET",
        auth: `Bearer ${TOKEN}`,
        body: undefined,
      },
    ]);
  });
});
