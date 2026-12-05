/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { scanForMalware } from "@/lib/utils/malware-scan";
import { safeJsonLd } from "@/lib/utils/sanitize-html";
import { parseShareCardInput } from "@/lib/sharing/share-card";
import { getIdNumberHmacSecret } from "@/lib/services/id-number-hmac";
import { excludedApiSecurityHeaders } from "@/lib/utils/api-security-headers";
import { applySecurityHeaders, buildCsp } from "@/lib/middleware/security-headers";
import { enforceCsrfToken, generateCsrfToken } from "@/lib/utils/csrf";
import { digestFoundationToken } from "@/lib/foundation/page-session-digest";
import {
  FOUNDATION_PAGE_SESSION_HEADER,
  forwardFoundationPageSession,
  readFoundationPageSession,
  rememberFoundationPageSession,
} from "@/lib/foundation/page-session-handoff";
import type { FoundationAccountContext } from "@/lib/foundation/account-context";

vi.mock("server-only", () => ({}));

describe("Phase 2 security regression suite", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  describe("1. PDF /ObjStm active-content scanner hardening", () => {
    const inner = deflateSync(Buffer.from("1 0 << /OpenAction << /S /JavaScript /JS (noop) >> >>"));

    it.each([
      [
        "dictionary string containing (obj) after /Type /ObjStm",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 /Note (obj) >>\nstream\n"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
      [
        "PDF comment between /Type and /ObjStm",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n<< /Type %comment\n/ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\n"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
      [
        ">4096-byte header padding before stream",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n" +
              " ".repeat(4100) +
              "<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\n"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
      [
        ">64 KB header padding before stream (LIM-APP-pdf-objstm-header fail-closed bound)",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n" +
              " ".repeat(66_000) +
              "<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\n"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
      [
        "bare CR after stream keyword",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\r"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
      [
        "endobj delimiter injected inside dict after /Type /ObjStm (fail closed)",
        Buffer.concat([
          Buffer.from(
            "%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Note (endobj) >>\nstream\n"
          ),
          inner,
          Buffer.from("\nendstream\nendobj\n"),
        ]),
      ],
    ])("rejects active PDF bypassing via %s", (_label, pdf) => {
      const result = scanForMalware(pdf, "application/pdf");
      expect(result.safe).toBe(false);
    });

    it("rejects /GoToR remote PDF navigation actions", () => {
      const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /S /GoToR /F (remote.pdf) >> endobj\n%%EOF");
      expect(scanForMalware(pdf, "application/pdf")).toEqual({
        safe: false,
        threat: "pdf-active-content-gotor",
      });
    });

    it("still permits benign compressed object streams", () => {
      const cleanInner = deflateSync(Buffer.from("1 0 << /Type /Catalog /Pages 2 0 R >>"));
      const pdf = Buffer.concat([
        Buffer.from(
          "%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\n"
        ),
        cleanInner,
        Buffer.from("\nendstream\nendobj\n"),
      ]);
      expect(scanForMalware(pdf, "application/pdf")).toEqual({ safe: true });
    });
  });

  describe("3. Signed x-vm-page-session handoff header", () => {
    const validHexSecret = "0123456789abcdef".repeat(4); // secret-scan: allow deterministic fixture
    const id = "00000000-0000-4000-8000-000000000001";
    const account = {
      version: 1,
      account_id: id,
      email: "member@example.invalid",
      phone: "+27820000000",
      profile: {
        display_name: "Thandiwe Ndlovu",
        public_name: "Thandiwe N.",
        bio: null,
        avatar_object_id: null,
        legal_first_name: null,
        legal_last_name: null,
        legal_name_locked: false,
        identity_verified: false,
        revision: 1,
        updated_at: "2026-11-01T00:00:00Z",
      },
      totp_enrolled: false,
      staff: null,
    } as FoundationAccountContext;
    const user = { id, aud: "authenticated", email: "member@example.invalid" } as User;

    it("rejects unsigned or tampered headers and accepts validly HMAC-signed ones", async () => {
      vi.stubEnv("HMAC_SECRET", validHexSecret);
      const token = "access-token-1";
      const tokenDigest = await digestFoundationToken(token);
      const unsigned = Buffer.from(
        JSON.stringify({ v: 1, exp: Date.now() + 10_000, token: tokenDigest, account, user })
      ).toString("base64url");
      expect(await readFoundationPageSession(unsigned, token)).toBeNull();
      expect(await readFoundationPageSession(`${unsigned}.${"A".repeat(43)}`, token)).toBeNull();

      const req = new NextRequest("https://verifymzansi.com/dashboard");
      await rememberFoundationPageSession(req, { tokenDigest, account, user });
      const res = forwardFoundationPageSession(
        req,
        NextResponse.next({ request: { headers: req.headers } })
      );
      const signed = res.headers.get(`x-middleware-request-${FOUNDATION_PAGE_SESSION_HEADER}`);
      expect(signed).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
      expect(await readFoundationPageSession(signed, token)).toEqual({ account, user });

      // Flipping a byte in the payload invalidates the MAC.
      const [payload, sig] = signed!.split(".");
      const tamperedPayload = (payload[0] === "A" ? "B" : "A") + payload.slice(1);
      expect(await readFoundationPageSession(`${tamperedPayload}.${sig}`, token)).toBeNull();
    });

    it("fails closed in production when HMAC_SECRET is missing or invalid", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("HMAC_SECRET", "INVALID_BUILD_PLACEHOLDER_HMAC_SEC_");
      const req = new NextRequest("https://verifymzansi.com/dashboard");
      await rememberFoundationPageSession(req, {
        tokenDigest: await digestFoundationToken("tok"),
        account,
        user,
      });
      const res = forwardFoundationPageSession(req, NextResponse.next());
      expect(res.headers.get(`x-middleware-request-${FOUNDATION_PAGE_SESSION_HEADER}`)).toBeNull();
    });

    it("rejects expired signed handoff headers", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-05T08:00:00Z"));
      vi.stubEnv("HMAC_SECRET", validHexSecret);
      const token = "access-token-exp";
      const req = new NextRequest("https://verifymzansi.com/dashboard");
      await rememberFoundationPageSession(req, {
        tokenDigest: await digestFoundationToken(token),
        account,
        user,
      });
      const res = forwardFoundationPageSession(req, NextResponse.next());
      const signed = res.headers.get(`x-middleware-request-${FOUNDATION_PAGE_SESSION_HEADER}`);
      expect(await readFoundationPageSession(signed, token)).toEqual({ account, user });
      vi.advanceTimersByTime(31_000);
      expect(await readFoundationPageSession(signed, token)).toBeNull();
    });
  });

  describe("4. JSON-LD HTML5 script-data breakout protection", () => {
    it("escapes <, >, &, and Unicode line separators while preserving JSON semantics", () => {
      const input = {
        name: "Offer <!--<script>alert(1)</script> & deals\u2028\u2029",
      };
      const serialized = safeJsonLd(input);
      expect(serialized).not.toContain("<");
      expect(serialized).not.toContain(">");
      expect(serialized).not.toContain("&");
      expect(serialized).not.toContain("\u2028");
      expect(serialized).not.toContain("\u2029");
      expect(JSON.parse(serialized)).toEqual(input);
    });
  });

  describe("6 & 10. Tightened CSP origins, COOP, and middleware-excluded API headers", () => {
    it("omits wildcard R2, bare GCS, unsplash, and staging media hosts in production CSP", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ENVIRONMENT", "production");
      const csp = buildCsp("prodnonce123");
      expect(csp).not.toContain("r2.cloudflarestorage.com");
      expect(csp).not.toContain("images.unsplash.com");
      expect(csp).not.toContain("media-staging.verifymzansi.com");
      const imgSrc = csp.split("; ").find((d) => d.startsWith("img-src "))!;
      const mediaSrc = csp.split("; ").find((d) => d.startsWith("media-src "))!;
      expect(imgSrc).not.toContain("storage.googleapis.com");
      expect(mediaSrc).not.toContain("storage.googleapis.com");
    });

    it("allows preview fixture images in explicit Playwright e2e mode but never when ENVIRONMENT=production", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VERIFYMZANSI_RUNTIME_MODE", "e2e");
      vi.stubEnv("PLAYWRIGHT_TEST_MODE", "1");
      vi.stubEnv("ENVIRONMENT", "");
      expect(buildCsp("e2enonce123")).toContain("https://images.unsplash.com");

      vi.stubEnv("ENVIRONMENT", "production");
      expect(buildCsp("prodnonce123")).not.toContain("images.unsplash.com");
    });

    it("sets Cross-Origin-Opener-Policy in applySecurityHeaders", () => {
      const response = NextResponse.next();
      applySecurityHeaders(response, "default-src 'self'");
      expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
    });

    it("emits baseline security headers and HSTS in production for excluded API routes", () => {
      vi.stubEnv("NODE_ENV", "production");
      const headers = excludedApiSecurityHeaders();
      expect(headers["X-Content-Type-Options"]).toBe("nosniff");
      expect(headers["X-Frame-Options"]).toBe("DENY");
      expect(headers["Referrer-Policy"]).toBe("no-referrer");
      expect(headers["Content-Security-Policy"]).toContain("default-src 'none'");
      expect(headers["Cache-Control"]).toContain("no-store");
      expect(headers["Strict-Transport-Security"]).toContain("max-age=31536000");
    });
  });

  describe("7. getIdNumberHmacSecret strict 64-hex validation", () => {
    beforeEach(() => {
      vi.stubEnv("STRICT_ENV_STARTUP_BLOCK", "0");
    });

    it("rejects fallback placeholder, non-hex, short, and low-entropy secrets", () => {
      for (const bad of [
        "",
        "INVALID_BUILD_PLACEHOLDER_HMAC_SEC_",
        "g".repeat(64),
        "0".repeat(64),
        "cafebabe".repeat(8),
        "12341234".repeat(8),
        "0123456789abcdef",
      ]) {
        vi.stubEnv("HMAC_SECRET", bad);
        expect(getIdNumberHmacSecret()).toBeNull();
      }
    });

    it("accepts a valid high-entropy 64-hex secret", () => {
      const valid = "0123456789abcdef".repeat(4); // secret-scan: allow deterministic fixture
      vi.stubEnv("HMAC_SECRET", valid);
      expect(getIdNumberHmacSecret()).toBe(valid);
    });
  });

  describe("13. Defense-in-depth: share-card poster allowlist & CSRF validation", () => {
    const base = {
      title: "Garden cottage",
      section: "Mzansi Market",
      price: "R1 200",
      location: "Cape Town",
      hasVideo: false,
    };

    it("refuses arbitrary third-party or credentialed poster URLs in parseShareCardInput", () => {
      expect(parseShareCardInput({ ...base, poster: "https://evil.example/img.png" })).toBeNull();
      expect(
        parseShareCardInput({ ...base, poster: "http://media.verifymzansi.com/media/a.png" })
      ).toBeNull();
      expect(
        parseShareCardInput({ ...base, poster: "https://user:pass@media.verifymzansi.com/a.png" })
      ).toBeNull();
      expect(
        parseShareCardInput({ ...base, poster: "https://verifymzansi.com/admin/secret" })
      ).toBeNull();
      expect(
        parseShareCardInput({
          ...base,
          poster: "https://verifymzansi.com/api/media/serve/media/a.png",
        })?.poster
      ).toBe("https://verifymzansi.com/api/media/serve/media/a.png");
    });

    it("enforces constant-time matching in enforceCsrfToken", () => {
      const token = generateCsrfToken();
      const ok = new NextRequest("https://verifymzansi.com/api/test", {
        method: "POST",
        headers: { cookie: `vm_csrf=${token}`, "x-csrf-token": token },
      });
      expect(enforceCsrfToken(ok)).toBeNull();

      const bad = new NextRequest("https://verifymzansi.com/api/test", {
        method: "POST",
        headers: { cookie: `vm_csrf=${token}`, "x-csrf-token": generateCsrfToken() },
      });
      expect(enforceCsrfToken(bad)?.status).toBe(403);
    });
  });
});
