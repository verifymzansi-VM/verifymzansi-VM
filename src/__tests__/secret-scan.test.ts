import { describe, expect, it } from "vitest";
import {
  isAllowedLine,
  SECRET_SCAN_RULES,
  shouldIgnoreSecretFinding,
} from "@/lib/security/secret-scan";

function getRule(name: string) {
  const rule = SECRET_SCAN_RULES.find((candidate) => candidate.name === name);
  expect(rule, `Expected secret scan rule \"${name}\" to exist`).toBeDefined();
  return rule!;
}

describe("secret scan allowlisting", () => {
  const fakeHash = "f".repeat(64);
  it("recognizes the exact public minimatch compatibility-patch fingerprint only", () => {
    const hash = "1116560a313bd23d00135c216b30253919dd04fd52f65985b1594babcee9fd22"; // secret-scan: allow public patch integrity
    const ruleName = "64-char hex string (potential encryption key)";
    for (const prefix of [
      "  minimatch@11.0.10",
      "      minimatch: 11.0.10",
      "        version: 11.0.10",
    ]) {
      const line = `${prefix}(patch_hash=${hash}):`;
      expect(shouldIgnoreSecretFinding({ filePath: "pnpm-lock.yaml", line, ruleName })).toBe(true);
      for (const unsafe of [
        line.replace(hash, fakeHash),
        `${line} ${fakeHash}`,
        line.replace("11.0.10", "11.0.11"),
      ])
        expect(
          shouldIgnoreSecretFinding({ filePath: "pnpm-lock.yaml", line: unsafe, ruleName })
        ).toBe(false);
      expect(shouldIgnoreSecretFinding({ filePath: "notes.txt", line, ruleName })).toBe(false);
      expect(
        shouldIgnoreSecretFinding({
          filePath: "pnpm-lock.yaml",
          line,
          ruleName: "Supabase secret key",
        })
      ).toBe(false);
    }
  });
  it("recognizes only the reviewed Sentry lockfile fingerprint and keeps other secrets blocking", () => {
    const hash = "fde48f895c304800de59be37296068150b1b441eb0f818aa88e479810a34c75a"; // secret-scan: allow public patch integrity
    const ruleName = "64-char hex string (potential encryption key)";
    for (const prefix of ["  '@sentry/nextjs@10.75.2", "        version: 10.75.2"]) {
      const line = `${prefix}(patch_hash=${hash})(next@16.4.1)`;
      expect(shouldIgnoreSecretFinding({ filePath: "pnpm-lock.yaml", line, ruleName })).toBe(true);
      for (const unsafe of [line.replace(hash, fakeHash), `${line} ${fakeHash}`])
        expect(
          shouldIgnoreSecretFinding({ filePath: "pnpm-lock.yaml", line: unsafe, ruleName })
        ).toBe(false);
      expect(shouldIgnoreSecretFinding({ filePath: "notes.txt", line, ruleName })).toBe(false);
      expect(
        shouldIgnoreSecretFinding({
          filePath: "pnpm-lock.yaml",
          line,
          ruleName: "Supabase secret key",
        })
      ).toBe(false);
    }
  });
  it("allows pnpm computed patch hashes without exempting neighbouring or named secrets", () => {
    for (const line of [
      `    hash: ${fakeHash}`,
      `  braces@3.0.3(patch_hash=${fakeHash}):`,
      `      braces: 3.0.3(patch_hash=${fakeHash})`,
      `        version: 3.0.3(patch_hash=${fakeHash})`,
    ])
      expect(
        shouldIgnoreSecretFinding({
          filePath: "pnpm-lock.yaml",
          line,
          ruleName: "64-char hex string (potential encryption key)",
        })
      ).toBe(true);
    for (const line of [
      `  braces@3.0.3(patch_hash=${fakeHash}): extra ${fakeHash}`,
      `HMAC_SECRET=${fakeHash}`,
    ])
      expect(
        shouldIgnoreSecretFinding({
          filePath: "pnpm-lock.yaml",
          line,
          ruleName: "64-char hex string (potential encryption key)",
        })
      ).toBe(false);
    expect(
      shouldIgnoreSecretFinding({
        filePath: "pnpm-lock.yaml",
        line: `HMAC_SECRET=${fakeHash}`,
        ruleName: "Hardcoded encryption or HMAC key assignment",
      })
    ).toBe(false);
    expect(
      shouldIgnoreSecretFinding({
        filePath: "notes.txt",
        line: `hash: ${fakeHash}`,
        ruleName: "64-char hex string (potential encryption key)",
      })
    ).toBe(false);
  });

  it("detects credential assignments in quoted JSON and bundled object keys", () => {
    const credentials = [
      [
        "Hardcoded service role key assignment",
        "SUPABASE_SERVICE_ROLE_KEY",
        "eyJ" + "a".repeat(32),
      ],
      ["Supabase access token", "SUPABASE_ACCESS_TOKEN", "sbp_" + "a".repeat(32)],
      ["Africa's Talking API key", "AFRICASTALKING_API_KEY", "atsk_" + "a".repeat(32)],
      ["Turnstile secret key", "TURNSTILE_SECRET_KEY", "0x" + "a".repeat(32)],
      ["Worker API key", "WORKER_API_KEY", "a".repeat(32)],
    ];
    for (const [name, key, value] of credentials) {
      const rule = getRule(name);
      for (const quote of ['"', "'"]) {
        const line = `{${quote}${key}${quote}:${quote}${value}${quote}}`;
        rule.pattern.lastIndex = 0;
        expect(rule.pattern.test(line), `${name} with ${quote} keys`).toBe(true);
        rule.pattern.lastIndex = 0;
        expect(
          shouldIgnoreSecretFinding({
            filePath: ".open-next/cloudflare/next-env.mjs",
            line,
            ruleName: name,
          })
        ).toBe(false);
      }
    }
  });

  it("allows explicit secret-scan comments", () => {
    expect(isAllowedLine('SUPABASE_SERVICE_ROLE_KEY: "fixture-secret" // secret-scan: allow')).toBe(
      true
    );
  });

  it("does not ignore real-looking secrets in non-fixture files", () => {
    expect(
      shouldIgnoreSecretFinding({
        filePath: "src/app/api/live/route.ts",
        line: 'TURNSTILE_SECRET_KEY: "test-secret-value"',
        ruleName: "Turnstile secret key",
      })
    ).toBe(false);
  });
  it("fixture words and a neighbouring fixture value cannot exempt another credential", () => {
    for (const line of [
      "TURNSTILE_SECRET_KEY: " + JSON.stringify("unrelatedSensitiveValue") + " // test fixture",
      'const test = "dummy_fixture"; TURNSTILE_SECRET_KEY: ' +
        JSON.stringify("unrelatedSensitiveValue"),
    ]) {
      expect(
        shouldIgnoreSecretFinding({
          filePath: "src/fixture.test.ts",
          line,
          ruleName: "Turnstile secret key",
        })
      ).toBe(false);
    }
    expect(
      shouldIgnoreSecretFinding({
        filePath: "src/fixture.test.ts",
        line: 'TURNSTILE_SECRET_KEY: "dummy_secret_key"',
        ruleName: "Turnstile secret key",
      })
    ).toBe(true);
  });

  it("allows skills lockfile computed hashes without ignoring other 64-char hex strings", () => {
    expect(
      shouldIgnoreSecretFinding({
        filePath: "skills-lock.json",
        line: `      "computedHash": "${fakeHash}"`,
        ruleName: "64-char hex string (potential encryption key)",
      })
    ).toBe(true);

    expect(
      shouldIgnoreSecretFinding({
        filePath: "notes.txt",
        line: fakeHash,
        ruleName: "64-char hex string (potential encryption key)",
      })
    ).toBe(false);
  });

  it("allows generated build artifact hashes without suppressing named secret rules", () => {
    const keyLine = '"KYC_ENCRYPTION_KEY": ' + JSON.stringify(fakeHash);
    const encryptionRule = getRule("Hardcoded encryption or HMAC key assignment");
    expect(encryptionRule.pattern.test(keyLine)).toBe(true);
    encryptionRule.pattern.lastIndex = 0;
    expect(
      shouldIgnoreSecretFinding({
        filePath: ".next/server/chunks/7493.js",
        line: keyLine,
        ruleName: encryptionRule.name,
      })
    ).toBe(false);
    expect(
      shouldIgnoreSecretFinding({
        filePath: ".open-next/server-functions/default/.next/prerender-manifest.json",
        line: fakeHash,
        ruleName: "64-char hex string (potential encryption key)",
      })
    ).toBe(true);

    expect(
      shouldIgnoreSecretFinding({
        filePath: ".next/server/chunks/7493.js",
        line: "const key = getSecret();",
        ruleName: "Stripe live secret",
      })
    ).toBe(false);
  });

  it("allows an image digest on a Dockerfile FROM line only", () => {
    const rule = "64-char hex string (potential encryption key)";
    expect(
      shouldIgnoreSecretFinding({
        filePath: "containers/video-copies/Dockerfile",
        line: `FROM node:22-alpine@sha256:${fakeHash}`,
        ruleName: rule,
      })
    ).toBe(true);
    expect(
      shouldIgnoreSecretFinding({
        filePath: "containers/video-copies/Dockerfile",
        line: `ENV KEY=${fakeHash}`,
        ruleName: rule,
      })
    ).toBe(false);
    expect(
      shouldIgnoreSecretFinding({
        filePath: "src/config.ts",
        line: `FROM node:22-alpine@sha256:${fakeHash}`,
        ruleName: rule,
      })
    ).toBe(false);
  });

  it("detects unquoted env-style secret assignments for supported credentials", () => {
    expect(
      getRule("Hardcoded service role key assignment").pattern.test(
        "SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.signature"
      )
    ).toBe(true);
    expect(
      getRule("Turnstile secret key").pattern.test(
        "TURNSTILE_SECRET_KEY=" + ["0x4AAAAAAC", "exampleSecret"].join("")
      )
    ).toBe(true);
    expect(
      getRule("Supabase access token").pattern.test(
        "SUPABASE_ACCESS_TOKEN=" + ["sbp_", "test1234567890abcdefghijklmnop"].join("")
      )
    ).toBe(true);
    expect(
      getRule("Africa's Talking API key").pattern.test(
        "AFRICASTALKING_API_KEY=" + ["atsk_", "test1234567890abcdefghijklmnop"].join("")
      )
    ).toBe(true);
    expect(
      getRule("Worker API key").pattern.test(
        "WORKER_API_KEY=" + ["example", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/="].join("")
      )
    ).toBe(true);
  });

  it("does not flag schema builders as hardcoded Turnstile secrets", () => {
    const rule = getRule("Turnstile secret key");

    expect(rule.pattern.test("TURNSTILE_SECRET_KEY: z.string().min(1)")).toBe(false);
    rule.pattern.lastIndex = 0;
    expect(rule.pattern.test("TURNSTILE_SECRET_KEY: z")).toBe(false);
  });

  it("does not flag obvious placeholder worker secrets", () => {
    expect(
      getRule("Worker API key").pattern.test("WORKER_API_KEY=replace_with_worker_secret")
    ).toBe(false);
    expect(getRule("Worker API key").pattern.test("WORKER_API_KEY=placeholder-worker-secret")).toBe(
      false
    );
  });
});
