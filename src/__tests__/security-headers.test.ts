import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/utils/csrf", () => ({
  ensureCsrfCookie: (_req: NextRequest, _res: NextResponse) => "test-csrf-token",
  CSRF_HEADER_NAME: "x-csrf-token",
}));

vi.mock("@/lib/config/env", () => ({
  env: (key: string) => {
    const map: Record<string, string> = {
      NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
      R2_PUBLIC_URL: "https://cdn.example.com",
      NEXT_PUBLIC_APP_URL: "https://app.verifymzansi.com",
    };
    return map[key] ?? "";
  },
}));

import {
  generateNonce,
  shouldUseStrictNonceCsp,
  buildCsp,
  DEFAULT_PERMISSIONS_POLICY,
  IDENTITY_CHECK_PERMISSIONS_POLICY,
  applySecurityHeaders,
  withSecurityHeaders,
} from "@/lib/middleware/security-headers";

function createRequest(path: string, hostname = "localhost"): NextRequest {
  return new NextRequest(`http://${hostname}:3000${path}`);
}

describe("generateNonce", () => {
  it("returns a 32-character hex-like string without dashes", () => {
    const nonce = generateNonce();
    expect(nonce).toHaveLength(32);
    expect(nonce).not.toContain("-");
    expect(/^[0-9a-f]+$/.test(nonce)).toBe(true);
  });

  it("produces unique values per call", () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).not.toBe(b);
  });
});

describe("shouldUseStrictNonceCsp", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns false in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(shouldUseStrictNonceCsp()).toBe(false);
  });

  it("returns true in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(shouldUseStrictNonceCsp()).toBe(true);
  });
});

describe("buildCsp", () => {
  it.each([null, "production-nonce"])("never trusts open package CDNs with nonce %s", (nonce) => {
    const csp = buildCsp(nonce);
    expect(csp).not.toContain("unpkg.com");
    expect(csp).not.toContain("cdn.jsdelivr.net");
    const scripts = csp.split("; ").find((value) => value.startsWith("script-src "))!;
    expect(scripts).not.toContain("'unsafe-eval'");
  });

  it("scopes Google Cloud Storage connections to the MediaPipe model bucket", () => {
    const connect = buildCsp(null)
      .split("; ")
      .find((value) => value.startsWith("connect-src "))!;
    expect(connect.split(" ")).toContain("https://storage.googleapis.com/mediapipe-models/");
    expect(connect.split(" ")).not.toContain("https://storage.googleapis.com");
  });
  it("includes default-src, base-uri, frame-ancestors, and object-src", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it("uses unsafe-inline for scripts when no nonce but NOT unsafe-eval", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });

  it("adds unsafe-eval to script-src only when allowDevEval is set", () => {
    const scripts = buildCsp(null, { allowDevEval: true })
      .split("; ")
      .find((value) => value.startsWith("script-src "))!;
    expect(scripts.split(" ")).toContain("'unsafe-eval'");
  });

  it("uses nonce-based scripts with explicit URL allowlists when nonce provided", () => {
    const csp = buildCsp("abc123");
    expect(csp).toContain(
      "script-src 'self' 'nonce-abc123' 'wasm-unsafe-eval' https://challenges.cloudflare.com https://static.cloudflareinsights.com;"
    );
    expect(csp).not.toContain("'strict-dynamic'");
    expect(csp).toContain("style-src 'self' 'nonce-abc123'");
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
  });

  it("includes Supabase and CDN origins in connect-src and img-src", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("https://test.supabase.co");
    expect(csp).toContain("https://cdn.example.com");
  });

  it("lets the video prefetch read the media hosts (connect-src)", () => {
    const connect = buildCsp("abc123")
      .split("; ")
      .find((value) => value.startsWith("connect-src "))!
      .split(" ");
    expect(connect).toContain("https://cdn.example.com");
    expect(connect).toContain("https://media.verifymzansi.com");
    expect(new Set(connect).size).toBe(connect.length);
  });

  it("includes wss:// Supabase origin for Realtime WebSocket connections", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("wss://test.supabase.co");
  });

  it("adds WebSocket sources when allowDevWebSocket is true", () => {
    const csp = buildCsp(null, { allowDevWebSocket: true });
    expect(csp).toContain("ws:");
    expect(csp).toContain("wss:");
  });

  it("does not add WebSocket sources when allowDevWebSocket is false", () => {
    const csp = buildCsp(null, { allowDevWebSocket: false });
    expect(csp).not.toContain("ws:");
  });

  it("adds upgrade-insecure-requests when enforceHttps is true", () => {
    const csp = buildCsp(null, { enforceHttps: true });
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("always includes report-to directive", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("report-to csp-endpoint");
  });

  it("includes Sentry ingest in connect-src", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("https://*.ingest.us.sentry.io");
  });

  it("includes Cloudflare Turnstile in frame-src and script-src", () => {
    const csp = buildCsp(null);
    expect(csp).toContain("frame-src https://challenges.cloudflare.com blob:");
    expect(csp).toContain("https://challenges.cloudflare.com");
  });
});

describe("applySecurityHeaders", () => {
  it("sets all required security headers", () => {
    const response = NextResponse.next();
    applySecurityHeaders(response, "default-src 'self'");

    expect(response.headers.get("Content-Security-Policy")).toBe("default-src 'self'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("Permissions-Policy")).toBe(DEFAULT_PERMISSIONS_POLICY);
    expect(response.headers.get("Report-To")).toContain("csp-endpoint");
  });

  it("emits an absolute CSP report endpoint in Report-To and Reporting-Endpoints", () => {
    const response = NextResponse.next();
    applySecurityHeaders(response, "default-src 'self'");

    const reportTo = JSON.parse(response.headers.get("Report-To")!) as {
      group: string;
      endpoints: Array<{ url: string }>;
    };
    expect(reportTo.endpoints[0].url).toBe("https://app.verifymzansi.com/api/csp-report");
    expect(response.headers.get("Reporting-Endpoints")).toBe(
      'csp-endpoint="https://app.verifymzansi.com/api/csp-report"'
    );
  });

  it("uses custom permissions policy when provided", () => {
    const response = NextResponse.next();
    const custom = "camera=(self), microphone=()";
    applySecurityHeaders(response, "default-src 'self'", custom);

    expect(response.headers.get("Permissions-Policy")).toBe(custom);
  });

  it("adds HSTS in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = NextResponse.next();
    applySecurityHeaders(response, "default-src 'self'");

    expect(response.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
    vi.unstubAllEnvs();
  });

  it("does not add HSTS in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const response = NextResponse.next();
    applySecurityHeaders(response, "default-src 'self'");

    expect(response.headers.get("Strict-Transport-Security")).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("withSecurityHeaders", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("applies full CSP and CSRF to successful responses", () => {
    const request = createRequest("/");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(response.headers.get("set-cookie")).toContain("vm_csrf=");
  });

  it("applies security policy to redirects without CSRF bootstrap", () => {
    const request = createRequest("/dashboard");
    const proxyResponse = NextResponse.redirect(new URL("/login", "http://localhost:3000"));
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("applies only basic security headers to error responses", () => {
    const request = createRequest("/api/test");
    const proxyResponse = NextResponse.json({ error: "test" }, { status: 403 });
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("allows same-origin camera access on /verification pages", () => {
    const request = createRequest("/verification/step-1");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Permissions-Policy")).toContain("camera=(self ");
  });

  it("lets only the verification page frame the ID check and lend it the camera", () => {
    for (const path of ["/verification", "/verification/step-1"]) {
      const response = withSecurityHeaders(createRequest(path), NextResponse.next());
      expect(response.headers.get("Permissions-Policy")).toBe(IDENTITY_CHECK_PERMISSIONS_POLICY);
      expect(response.headers.get("Content-Security-Policy")).toContain(
        "frame-src https://challenges.cloudflare.com blob: https://verify.didit.me;"
      );
    }
    // The camera only: the microphone stays off for the frame too.
    expect(IDENTITY_CHECK_PERMISSIONS_POLICY).toBe(
      DEFAULT_PERMISSIONS_POLICY.replace("camera=(self)", 'camera=(self "https://verify.didit.me")')
    );
    expect(IDENTITY_CHECK_PERMISSIONS_POLICY).toContain("microphone=()");
    for (const path of [
      "/",
      "/verify/continue",
      "/verificationx",
      "/dashboard",
      "/api/verification/status",
    ]) {
      const response = withSecurityHeaders(createRequest(path), NextResponse.next());
      expect(response.headers.get("Permissions-Policy")).toBe(DEFAULT_PERMISSIONS_POLICY);
      expect(response.headers.get("Content-Security-Policy")).not.toContain("verify.didit.me");
    }
  });

  it("keeps same-origin camera access available on non-verification app documents", () => {
    const request = createRequest("/login?returnUrl=%2Fverification");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Permissions-Policy")).toContain("camera=(self)");
  });

  it("lets the public media handler choose caching from its response outcome", () => {
    const request = createRequest("/api/media/serve/media/listing/example.jpg");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.has("Cache-Control")).toBe(false);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("keeps signed-out public document responses private and revalidated while allowing bfcache", () => {
    const request = createRequest("/");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Cache-Control")).toBe("private, no-cache, must-revalidate");
  });

  it("keeps auth and protected document responses strictly no-store", () => {
    for (const path of ["/login", "/dashboard", "/admin", "/verification", "/post/create"]) {
      const response = withSecurityHeaders(createRequest(path), NextResponse.next());
      expect(response.headers.get("Cache-Control"), path).toBe(
        "private, no-store, no-cache, must-revalidate"
      );
    }
  });

  it("prevents non-media API responses from being cached", () => {
    const request = createRequest("/api/profile/update");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Cache-Control")).toBe(
      "private, no-store, no-cache, must-revalidate"
    );
  });

  it("prevents the CSRF token API response from being cached", () => {
    const request = createRequest("/api/csrf");
    const proxyResponse = NextResponse.next();
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe(
      "private, no-store, no-cache, must-revalidate"
    );
  });

  it("prevents API error payloads from being cached", () => {
    const request = createRequest("/api/admin/verification/evidence");
    const proxyResponse = NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const response = withSecurityHeaders(request, proxyResponse);

    expect(response.headers.get("Cache-Control")).toBe(
      "private, no-store, no-cache, must-revalidate"
    );
  });
});

// Item 31: a page or answer that can differ per visitor is never kept by a
// shared cache. Pages carry a per-visit CSP nonce and CSRF token and set the
// CSRF cookie, so even a signed-out page is private.
describe("cache policy for signed-out and signed-in visitors", () => {
  const PRIVATE_REVALIDATE = "private, no-cache, must-revalidate";
  const NO_STORE = "private, no-store, no-cache, must-revalidate";
  const SESSION_COOKIE = "sb-project-auth-token=signed-in";

  function visit(path: string, cookie?: string) {
    return new NextRequest(`https://verifymzansi.com${path}`, {
      headers: cookie ? { cookie } : {},
    });
  }

  it("keeps a public post page private and revalidated for a signed-out visitor (bfcache-safe)", () => {
    const response = withSecurityHeaders(
      visit("/listing/11111111-1111-4111-8111-111111111111"),
      NextResponse.next()
    );
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_REVALIDATE);
    expect(response.headers.get("set-cookie")).toContain("vm_csrf=");
  });

  it("keeps the same page strictly no-store for a signed-in visitor", () => {
    const response = withSecurityHeaders(
      visit("/listing/11111111-1111-4111-8111-111111111111", SESSION_COOKIE),
      NextResponse.next()
    );
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
  });

  it("keeps signed-in API reads private, including organisation addresses beside the public [slug] read", () => {
    for (const path of [
      "/api/notifications",
      "/api/businesses?mine=true",
      "/api/foundation/organisations/mine",
      "/api/foundation/organisations/applications",
      "/api/foundation/organisations/sponsorships",
    ]) {
      const response = withSecurityHeaders(visit(path, SESSION_COOKIE), NextResponse.next());
      expect(response.headers.get("Cache-Control"), path).toBe(NO_STORE);
    }
    const postListings = new NextRequest("https://verifymzansi.com/api/listings", {
      method: "POST",
    });
    expect(
      withSecurityHeaders(postListings, NextResponse.next()).headers.get("Cache-Control")
    ).toBe(NO_STORE);
  });

  it("allows anonymous public discovery and org search GET APIs to own their short-TTL cache headers", () => {
    for (const path of [
      "/api/listings?limit=24",
      "/api/businesses?page=1&limit=24",
      "/api/promotions?page=1&limit=12",
      "/api/feed/browse?v=market",
      "/api/feed/slides?refs=l.1",
      "/api/feed/direct?ref=l.1",
      "/api/organisations/search?purpose=filter",
    ]) {
      const response = withSecurityHeaders(visit(path), NextResponse.next());
      expect(response.headers.has("Cache-Control"), path).toBe(false);
    }
  });

  it("keeps a response that refreshes the session cookie private", () => {
    const proxyResponse = NextResponse.next();
    proxyResponse.cookies.set("sb-project-auth-token", "refreshed");
    const response = withSecurityHeaders(visit("/mzansi-market", SESSION_COOKIE), proxyResponse);
    expect(response.headers.get("set-cookie")).toContain("sb-project-auth-token=refreshed");
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
  });

  it("never lets an error page be kept: a missing post, a throttled page, a refused address", () => {
    const missingPost = NextResponse.rewrite(
      new URL("https://verifymzansi.com/listing/11111111-1111-4111-8111-111111111111"),
      { status: 404 }
    );
    expect(
      withSecurityHeaders(
        visit("/listing/11111111-1111-4111-8111-111111111111"),
        missingPost
      ).headers.get("Cache-Control")
    ).toBe(NO_STORE);
    for (const status of [404, 429, 503]) {
      const response = withSecurityHeaders(
        visit("/mzansi-market"),
        new NextResponse("error", { status })
      );
      expect(response.headers.get("Cache-Control"), String(status)).toBe(NO_STORE);
    }
  });
});
