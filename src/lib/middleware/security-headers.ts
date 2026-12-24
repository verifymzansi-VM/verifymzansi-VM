import { BUSY_PAGE_POLICY } from "@/lib/busy-page";
import { NextResponse, type NextRequest } from "next/server";
import { ensureCsrfCookie, CSRF_HEADER_NAME } from "@/lib/utils/csrf";
import { hasAuthSessionCookie } from "@/lib/supabase/auth-session-cookie";
import { env } from "@/lib/config/env";
import { IDENTITY_CHECK_FRAME_ORIGIN } from "@/lib/verification/identity-check-frame";
import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";

// -- Nonce & CSP helpers -----------------------------------------------------

/** Generate a per-request CSP nonce. */
export function generateNonce(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function shouldUseStrictNonceCsp(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Build a nonce-based Content-Security-Policy string. */
export function buildCsp(
  nonce: string | null,
  options?: {
    allowDevWebSocket?: boolean;
    allowDevEval?: boolean;
    enforceHttps?: boolean;
    /** The verification page may frame the automatic ID check. */
    allowIdentityCheckFrame?: boolean;
  }
): string {
  const supabaseOrigin = env("NEXT_PUBLIC_SUPABASE_URL") ?? "";
  const cdnOrigin = env("R2_PUBLIC_URL") ?? "";

  // Supabase Realtime uses WebSockets — derive wss:// origin so the CSP
  // connect-src allows the upgrade.  Without this iOS Safari throws
  // SecurityError("The operation is insecure") and the app crashes.
  let supabaseWsOrigin = "";
  if (supabaseOrigin) {
    try {
      const u = new URL(supabaseOrigin);
      supabaseWsOrigin = `wss://${u.host}`;
    } catch {
      /* invalid URL – skip */
    }
  }

  const isNonProdOrStaging =
    process.env.NODE_ENV !== "production" || process.env.ENVIRONMENT === "staging";
  const stagingMediaHost = isNonProdOrStaging ? " https://media-staging.verifymzansi.com" : "";

  const connectSrcValues = [
    "'self'",
    // The FFmpeg worker fetches its decompressed core from a same-origin blob
    // URL; browsers that apply the page policy to workers need this.
    "blob:",
    ...(supabaseOrigin ? [supabaseOrigin] : []),
    ...(supabaseWsOrigin ? [supabaseWsOrigin] : []),
    // Video players warm the start of the next video with a byte-range fetch
    // (src/lib/media/video-prefetch.ts); the media host's CORS allows it.
    ...(cdnOrigin ? [cdnOrigin] : []),
    "https://media.verifymzansi.com",
    ...(stagingMediaHost ? [stagingMediaHost.trim()] : []),
    "https://*.ingest.us.sentry.io",
    "https://challenges.cloudflare.com",
    "https://static.cloudflareinsights.com",
    // MediaPipe face-liveness model (client-side KYC selfie liveness). Scoped
    // to Google's model bucket: storage.googleapis.com hosts every public GCS
    // bucket, so the bare host would let anyone's bucket receive requests.
    // The FFmpeg and MediaPipe WASM runtimes are self-hosted under /vendor.
    "https://storage.googleapis.com/mediapipe-models/",
  ];

  if (options?.allowDevWebSocket) {
    connectSrcValues.splice(1, 0, "ws:", "wss:");
  }

  const connectSrc = `connect-src ${[...new Set(connectSrcValues)].join(" ")}`;
  // NOTE: 'strict-dynamic' is intentionally omitted. Cloudflare's edge
  // auto-injects scripts (Web Analytics beacon, Bot Management challenge-
  // platform) that cannot receive a nonce. With 'strict-dynamic' those
  // scripts are blocked because URL allowlists are ignored. Using nonce +
  // explicit URL allowlists gives strong XSS protection while remaining
  // compatible with Cloudflare's infrastructure.
  // Never allow open package CDNs (unpkg, jsdelivr): anyone can publish there.
  // React's development build uses eval() to rebuild server call stacks for the
  // dev overlay; production React never calls eval, so this is `next dev` only.
  const devEval = options?.allowDevEval ? " 'unsafe-eval'" : "";
  const scriptSrc = nonce
    ? `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'${devEval} https://challenges.cloudflare.com https://static.cloudflareinsights.com`
    : `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${devEval} https://challenges.cloudflare.com https://static.cloudflareinsights.com`;
  const styleSrc = nonce ? `style-src 'self' 'nonce-${nonce}'` : "style-src 'self' 'unsafe-inline'";
  const devPreviewImgHost =
    process.env.NODE_ENV !== "production" || isPlaywrightTestMode()
      ? " https://images.unsplash.com"
      : "";
  const imgSrcValues = [
    "'self'",
    "blob:",
    ...(supabaseOrigin ? [supabaseOrigin] : []),
    ...(cdnOrigin ? [cdnOrigin] : []),
    "https://media.verifymzansi.com",
    ...(stagingMediaHost ? [stagingMediaHost.trim()] : []),
    ...(devPreviewImgHost ? [devPreviewImgHost.trim()] : []),
  ];
  const mediaSrcValues = [
    "'self'",
    "blob:",
    ...(cdnOrigin ? [cdnOrigin] : []),
    "https://media.verifymzansi.com",
    ...(stagingMediaHost ? [stagingMediaHost.trim()] : []),
  ];
  const directives = [
    "default-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    scriptSrc,
    styleSrc,
    // React/Next components such as next/image emit inline style attributes
    // for layout-critical positioning. Keep style tags nonce-bound, but allow
    // style attributes so media and responsive UI render under the production CSP.
    ...(nonce ? ["style-src-attr 'unsafe-inline'"] : []),
    // Media hosts: media.verifymzansi.com is the R2 public custom domain that
    // serves videos directly (and is the canonical host for platform media).
    `img-src ${[...new Set(imgSrcValues)].join(" ")}`,
    `media-src ${[...new Set(mediaSrcValues)].join(" ")}`,
    "font-src 'self'",
    connectSrc,
    // blob: lets staff read decrypted PDF evidence in an iframe (KYC and CIPC
    // case files are fetched, then shown from a same-origin blob URL).
    `frame-src https://challenges.cloudflare.com blob:${options?.allowIdentityCheckFrame ? ` ${IDENTITY_CHECK_FRAME_ORIGIN}` : ""}`,
    "form-action 'self'",
    "worker-src 'self' blob:",
  ];

  if (options?.enforceHttps) {
    directives.push("upgrade-insecure-requests");
  }

  directives.push("report-to csp-endpoint");

  return directives.join("; ");
}

// -- Permissions policy ------------------------------------------------------

export const DEFAULT_PERMISSIONS_POLICY =
  // Permissions Policy is bound to the top-level document for the lifetime of
  // the SPA session. Users often enter verification after loading /login or
  // another route first, so camera must be allowed for same-origin documents up
  // front or the browser blocks getUserMedia without showing a prompt.
  "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), magnetometer=(), gyroscope=()";

/**
 * The verification page also lends the camera (only the camera) to the
 * automatic ID check's frame. Both policies are bound to the document that
 * was loaded, so the frame works only when the verification page itself was
 * loaded as a document, not reached by an in-app navigation.
 */
export const IDENTITY_CHECK_PERMISSIONS_POLICY = DEFAULT_PERMISSIONS_POLICY.replace(
  "camera=(self)",
  `camera=(self "${IDENTITY_CHECK_FRAME_ORIGIN}")`
);

/** The page that embeds the automatic ID check. */
function isIdentityCheckPage(pathname: string) {
  return pathname === "/verification" || pathname.startsWith("/verification/");
}

// -- Header application -----------------------------------------------------

/** Signed-in organisation addresses one segment deep, which the public
 * `[slug]` pattern would otherwise take for a public organisation page. Their
 * handlers also answer `private, no-store`; this keeps the proxy's default too. */
const SIGNED_IN_ORGANISATION_SEGMENTS = new Set([
  "invites",
  "mine",
  "applications",
  "sponsorships",
]);

function isPublicOrganisationCacheableApi(pathname: string): boolean {
  if (pathname === "/api/organisations/affiliations") return true;
  if (pathname === "/api/organisations/search") return true;
  if (pathname === "/api/foundation/organisations") return true;
  if (!pathname.startsWith("/api/foundation/organisations/")) return false;
  const rest = pathname.slice("/api/foundation/organisations/".length);
  if (!rest || rest.includes("/")) return false;
  return !SIGNED_IN_ORGANISATION_SEGMENTS.has(rest);
}

const PUBLIC_DISCOVERY_API_PATHS = new Set([
  "/api/listings",
  "/api/businesses",
  "/api/promotions",
  "/api/feed/browse",
  "/api/feed/slides",
  "/api/feed/direct",
]);

function isPublicDiscoveryCacheableRequest(request: NextRequest): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const pathname = request.nextUrl.pathname;
  if (!PUBLIC_DISCOVERY_API_PATHS.has(pathname)) return false;
  // /api/businesses?mine=true returns the signed-in member's own businesses.
  if (pathname === "/api/businesses" && request.nextUrl.searchParams.get("mine") === "true") {
    return false;
  }
  return true;
}

function isCacheableAssetRequest(pathname: string): boolean {
  return (
    pathname.startsWith("/api/media/serve/") ||
    pathname.startsWith("/api/share-preview/") ||
    pathname.startsWith("/images/") ||
    isPublicOrganisationCacheableApi(pathname)
  );
}

function isRouteOwnedCacheApi(request: NextRequest): boolean {
  const pathname = request.nextUrl.pathname;
  return (
    isCacheableAssetRequest(pathname) ||
    pathname.startsWith("/api/profile/avatar/") ||
    isPublicDiscoveryCacheableRequest(request)
  );
}

function shouldSkipCsrfBootstrap(request: NextRequest): boolean {
  // Layout bootstrap is only for document reads. API/mutation requests must
  // retain the client's token, including missing and incorrect proof.
  return (
    request.nextUrl.pathname.startsWith("/api/") ||
    isCacheableAssetRequest(request.nextUrl.pathname) ||
    !["GET", "HEAD"].includes(request.method)
  );
}

function getAssetCacheControl(pathname: string): string | null {
  if (pathname.startsWith("/images/")) {
    return "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400";
  }

  return null;
}

const NO_STORE_DOCUMENT_PREFIXES = [
  "/dashboard",
  "/admin",
  "/staff",
  "/billing",
  "/verification",
  "/verify",
  "/post",
  "/account",
  "/appeals",
  "/dsar",
  "/banned",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/auth",
  "/pay-invoice",
  "/organisation-invite",
];

function isSensitiveDocumentPath(pathname: string): boolean {
  return NO_STORE_DOCUMENT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function shouldRelaxDocumentCache(pathname: string): boolean {
  return !pathname.startsWith("/api/") && !pathname.startsWith("/_next/");
}

function shouldPreventApiCaching(request: NextRequest): boolean {
  return request.nextUrl.pathname.startsWith("/api/") && !isRouteOwnedCacheApi(request);
}

function applyNoStoreCacheControl(response: NextResponse): void {
  response.headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
}

/**
 * Anonymous public pages stay private and always revalidate on navigation
 * (never stored by shared caches because each response carries a per-visit CSP
 * nonce and CSRF cookie), but omit `no-store` so browsers can use back/forward
 * cache (bfcache) for instant Back navigation on mobile.
 */
function applyPrivateRevalidateCacheControl(response: NextResponse): void {
  response.headers.set("Cache-Control", "private, no-cache, must-revalidate");
}

/** Attach all standard security headers to a response. */
export function applySecurityHeaders(
  response: NextResponse,
  csp: string,
  permissionsPolicy: string = DEFAULT_PERMISSIONS_POLICY
): void {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  response.headers.set("Permissions-Policy", permissionsPolicy);
  // The Reporting API requires absolute endpoint URLs — a relative path is
  // silently ignored and CSP reports are never delivered.
  const appUrl = (env("NEXT_PUBLIC_APP_URL") ?? "").replace(/\/+$/, "");
  const cspReportUrl = `${appUrl}/api/csp-report`;
  response.headers.set(
    "Report-To",
    JSON.stringify({
      group: "csp-endpoint",
      max_age: 86400,
      endpoints: [{ url: cspReportUrl }],
    })
  );
  // Reporting-Endpoints is the modern successor to Report-To; send both.
  response.headers.set("Reporting-Endpoints", `csp-endpoint="${cspReportUrl}"`);

  if (process.env.NODE_ENV === "production") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains; preload"
    );
  }
}

// -- Cookie helpers ----------------------------------------------------------

/** The retired stub browser suite's session cookie; a stale one is cleared. */
const PLAYWRIGHT_SESSION_COOKIE = "vmz_pw_session";

function clearPlaywrightSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: PLAYWRIGHT_SESSION_COOKIE,
    value: "",
    path: "/",
    maxAge: 0,
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

/** Marks a request the proxy already rewrote (see notFoundPage in proxy-handler.ts). */
export const REWRITTEN_REQUEST_HEADER = "x-vm-rewritten";

function buildDocumentCsp(request: NextRequest, pathname: string) {
  const nonce = shouldUseStrictNonceCsp() ? generateNonce() : null;
  const isSecureRequest =
    request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  const identityCheckPage = isIdentityCheckPage(pathname);
  const csp = buildCsp(nonce, {
    allowDevWebSocket: process.env.NODE_ENV !== "production",
    allowDevEval: process.env.NODE_ENV === "development",
    enforceHttps: isSecureRequest,
    allowIdentityCheckFrame: identityCheckPage,
  });
  return { nonce, identityCheckPage, csp };
}

/**
 * Wrap a proxy result with CSP nonce + security headers.
 * Redirects and error responses get basic security headers only.
 */
export function withSecurityHeaders(
  request: NextRequest,
  proxyResponse: NextResponse
): NextResponse {
  const pathname = request.nextUrl.pathname;
  const shouldClearPlaywrightSession = !!request.cookies.get(PLAYWRIGHT_SESSION_COOKIE)?.value;
  // A rewrite or pass-through still renders a page (a missing post's "not
  // available" page carries status 404), so it gets the page policy, nonce and
  // CSRF token.
  const rewriteTarget = proxyResponse.headers.get("x-middleware-rewrite");
  const rendersPage =
    Boolean(rewriteTarget) || proxyResponse.headers.get("x-middleware-next") === "1";

  if (proxyResponse.headers.has("location") || (proxyResponse.status >= 400 && !rendersPage)) {
    if (shouldClearPlaywrightSession) {
      clearPlaywrightSessionCookie(proxyResponse);
    }

    // These responses do not render application HTML. Preserve their body,
    // cookies and Location, while enforcing policy on first contact too.
    applySecurityHeaders(
      proxyResponse,
      proxyResponse.status === 429 &&
        proxyResponse.headers.get("content-type")?.startsWith("text/html")
        ? BUSY_PAGE_POLICY
        : "default-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    );
    // An error (a throttled page, a refused address) is never kept by a
    // browser or shared cache: it must not outlive the problem.
    if (pathname.startsWith("/api/") || proxyResponse.status >= 400) {
      applyNoStoreCacheControl(proxyResponse);
    }
    return proxyResponse;
  }

  // Fast-path for API and cacheable asset/mutation routes: skip HTML document
  // CSP nonce construction, CSRF bootstrap cookies, and request cloning.
  // A Set-Cookie on cacheable responses forces browsers and CDNs to treat them
  // as private, overriding the cache policy chosen by the handler.
  if (shouldSkipCsrfBootstrap(request)) {
    if (shouldClearPlaywrightSession) {
      clearPlaywrightSessionCookie(proxyResponse);
    }

    if (pathname.startsWith("/api/")) {
      applySecurityHeaders(
        proxyResponse,
        "default-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      );
      if (shouldPreventApiCaching(request)) {
        applyNoStoreCacheControl(proxyResponse);
      }
      return proxyResponse;
    }

    const { nonce, csp } = buildDocumentCsp(request, pathname);
    applySecurityHeaders(proxyResponse, csp);
    const assetCacheControl = getAssetCacheControl(pathname);
    if (assetCacheControl) {
      proxyResponse.headers.set("Cache-Control", assetCacheControl);
    }
    if (nonce) {
      proxyResponse.headers.set("x-nonce", nonce);
    }

    return proxyResponse;
  }

  const { nonce, identityCheckPage, csp } = buildDocumentCsp(request, pathname);

  // Inject x-nonce so Server Components can read it via `headers()`
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-current-pathname", pathname);
  if (nonce) {
    requestHeaders.set("x-nonce", nonce);
  } else {
    requestHeaders.delete("x-nonce");
  }
  requestHeaders.set("Content-Security-Policy", csp);

  // Build a temporary response to let ensureCsrfCookie resolve the token
  // (reads existing cookie or generates a new one), then forward the token
  // as a request header so Server Components can inject it via <meta>.
  const csrfResponse = NextResponse.next();
  const csrfToken = ensureCsrfCookie(request, csrfResponse);
  requestHeaders.set(CSRF_HEADER_NAME, csrfToken);

  // A rewritten request is marked so the proxy never rewrites it again (a
  // server that fetches the rewrite as an outside address would loop).
  if (rewriteTarget) requestHeaders.set(REWRITTEN_REQUEST_HEADER, "1");
  else requestHeaders.delete(REWRITTEN_REQUEST_HEADER);
  const response = rewriteTarget
    ? NextResponse.rewrite(new URL(rewriteTarget, request.url), {
        status: proxyResponse.status,
        request: { headers: requestHeaders },
      })
    : NextResponse.next({
        status: proxyResponse.status,
        request: { headers: requestHeaders },
      });

  // Transfer the CSRF cookie from the temporary response.
  const csrfCookie = csrfResponse.cookies.get("vm_csrf");
  if (csrfCookie) {
    response.cookies.set(csrfCookie);
  } else {
    const isSecure =
      request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
    response.cookies.set({
      name: "vm_csrf",
      value: csrfToken,
      httpOnly: false,
      sameSite: "lax",
      secure: isSecure,
      path: "/",
      maxAge: 60 * 60 * 12,
    });
  }

  // Preserve cookies set during auth (Supabase session refresh, etc.)
  for (const cookie of proxyResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }

  if (shouldClearPlaywrightSession) {
    clearPlaywrightSessionCookie(response);
  }

  // Preserve any non-cookie headers the routing layer already attached.
  for (const [headerName, headerValue] of proxyResponse.headers.entries()) {
    const normalizedHeaderName = headerName.toLowerCase();
    if (
      normalizedHeaderName === "content-security-policy" ||
      normalizedHeaderName === "x-nonce" ||
      normalizedHeaderName === "set-cookie" ||
      normalizedHeaderName === "x-middleware-set-cookie" ||
      normalizedHeaderName === "x-middleware-override-headers" ||
      normalizedHeaderName.startsWith("x-middleware-request-")
    ) {
      continue;
    }

    response.headers.set(headerName, headerValue);
  }

  applySecurityHeaders(
    response,
    csp,
    identityCheckPage ? IDENTITY_CHECK_PERMISSIONS_POLICY : DEFAULT_PERMISSIONS_POLICY
  );
  if (
    shouldRelaxDocumentCache(request.nextUrl.pathname) &&
    !response.headers.has("Cache-Control") &&
    (request.method === "GET" || request.method === "HEAD")
  ) {
    const requestHasSession = hasAuthSessionCookie(
      request.cookies.getAll().map((cookie) => cookie.name)
    );
    const responseSetsSession = hasAuthSessionCookie(
      proxyResponse.cookies.getAll().map((cookie) => cookie.name)
    );
    const isErrorStatus = response.status >= 400;
    if (
      requestHasSession ||
      responseSetsSession ||
      isErrorStatus ||
      isSensitiveDocumentPath(request.nextUrl.pathname)
    ) {
      applyNoStoreCacheControl(response);
    } else {
      applyPrivateRevalidateCacheControl(response);
    }
  }
  if (shouldPreventApiCaching(request) && !response.headers.has("Cache-Control")) {
    applyNoStoreCacheControl(response);
  }
  if (nonce) {
    response.headers.set("x-nonce", nonce);
  }

  return response;
}
