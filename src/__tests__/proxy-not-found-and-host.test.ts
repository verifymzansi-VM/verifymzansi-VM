import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";

const { checkFoundationPageAccess, isMissingDetailPage } = vi.hoisted(() => ({
  checkFoundationPageAccess: vi.fn(),
  isMissingDetailPage: vi.fn(),
}));
vi.mock("@/lib/foundation/page-access", () => ({ checkFoundationPageAccess }));
vi.mock("@/lib/foundation/missing-detail-page", () => ({ isMissingDetailPage }));

import { middleware } from "@/middleware";
import { BUSY_PAGE_POLICY } from "@/lib/busy-page";
import { withSecurityHeaders } from "@/lib/middleware/security-headers";
import { routeRequest } from "@/proxy-handler";

const POST = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";

function request(
  path: string,
  { host = "localhost:3000", headers = {} as Record<string, string>, method = "GET" } = {}
) {
  return new NextRequest(`http://${host}${path}`, {
    method,
    headers: { host, ...headers },
  });
}

describe("proxy — www moves to the apex domain", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["/", "https://verifymzansi.com/"],
    [
      "/mzansi-market?category=vehicles&page=2",
      "https://verifymzansi.com/mzansi-market?category=vehicles&page=2",
    ],
    [`/listing/${POST}`, `https://verifymzansi.com/listing/${POST}`],
    ["/dashboard", "https://verifymzansi.com/dashboard"],
  ])("redirects www%s permanently, keeping the path and query", async (path, target) => {
    const response = await middleware(request(path, { host: "www.verifymzansi.com" }));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(target);
    expect(checkFoundationPageAccess).not.toHaveBeenCalled();
    expect(isMissingDetailPage).not.toHaveBeenCalled();
  });

  it("matches the host without regard to case or port", async () => {
    const response = await routeRequest(request("/pricing", { host: "WWW.VerifyMzansi.com:443" }));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://verifymzansi.com/pricing");
  });

  it("keeps the method for a form sent to www (308)", async () => {
    const response = await routeRequest(
      request("/api/contact", { host: "www.verifymzansi.com", method: "POST" })
    );
    expect(response.status).toBe(308);
  });

  it.each([
    "verifymzansi.com",
    "staging.verifymzansi.com",
    "localhost:3000",
    "wwwverifymzansi.com",
  ])("leaves %s alone", async (host) => {
    const response = await routeRequest(request("/pricing", { host }));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("proxy — real 404 for missing detail pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isMissingDetailPage.mockResolvedValue(false);
  });

  it.each([
    "/listing/not-a-uuid",
    "/listing/12345",
    "/mzansi-business/not-a-uuid",
    "/tourism-events/not-a-uuid",
    "/organisation/No_Such_Org",
    "/organisation/ab",
  ])("answers a malformed address %s with 404 without a read", async (path) => {
    const response = await routeRequest(request(path));
    expect(response.status).toBe(404);
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(path);
    expect(isMissingDetailPage).not.toHaveBeenCalled();
  });

  it.each([
    [`/listing/${POST}`, { area: "listing", id: POST }],
    [`/mzansi-business/${POST}`, { area: "business", id: POST }],
    [`/tourism-events/${POST}`, { area: "tourism", id: POST }],
    ["/organisation/no-such-org", { area: "organisation", slug: "no-such-org" }],
  ])("answers %s with 404 when the read finds nothing", async (path, page) => {
    isMissingDetailPage.mockResolvedValue(true);
    const response = await routeRequest(request(path));
    expect(isMissingDetailPage).toHaveBeenCalledWith(page);
    expect(response.status).toBe(404);
    // Same address: the page renders its own "not available" design.
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(path);
  });

  it("lets an existing post render as before", async () => {
    const response = await routeRequest(request(`/listing/${POST}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("leaves the app's own navigation and prefetch fetches to the page", async () => {
    // Next.js strips its RSC headers before the proxy; the app's own fetches
    // are "cors" (or "same-origin") with Sec-Fetch-Dest "empty".
    for (const mode of ["cors", "same-origin"]) {
      const response = await routeRequest(
        request("/listing/not-a-uuid", {
          headers: { "sec-fetch-dest": "empty", "sec-fetch-mode": mode },
        })
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
    expect(isMissingDetailPage).not.toHaveBeenCalled();
  });

  it.each([
    ["a browser page load", { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" }],
    // The site's service worker passes page loads on with Sec-Fetch-Dest "empty".
    [
      "a page load passed on by the service worker",
      { "sec-fetch-dest": "empty", "sec-fetch-mode": "navigate" },
    ],
    ["a crawler without fetch metadata", {}],
  ])("checks %s", async (_label, headers) => {
    const response = await routeRequest(request("/listing/not-a-uuid", { headers }));
    expect(response.status).toBe(404);
  });

  it("never rewrites a request it already rewrote (no loop)", async () => {
    isMissingDetailPage.mockResolvedValue(true);
    const response = await routeRequest(
      request(`/listing/${POST}`, { headers: { "x-vm-rewritten": "1" } })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(isMissingDetailPage).not.toHaveBeenCalled();
  });

  it("answers 404 on the pass-through when the server's own address differs from the Host", async () => {
    // `next start -H 127.0.0.1` sees http://localhost:<port> while the browser
    // sends Host 127.0.0.1:<port>; a rewrite would be fetched again as an
    // outside address. The status rides on the pass-through instead.
    const mismatched = new NextRequest("http://localhost:3110/listing/not-a-uuid", {
      headers: { host: "127.0.0.1:3110" },
    });
    const response = await routeRequest(mismatched);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();

    const wrapped = await middleware(
      new NextRequest("http://localhost:3110/listing/not-a-uuid", {
        headers: { host: "127.0.0.1:3110", accept: "text/html" },
      })
    );
    expect(wrapped.status).toBe(404);
    expect(wrapped.headers.get("x-middleware-next")).toBe("1");
    expect(wrapped.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(wrapped.headers.get("x-middleware-request-x-vm-rewritten")).toBeNull();
  });

  it.each(["/listing", "/mzansi-business", "/tourism-events", "/pricing", `/listing/${POST}/x`])(
    "does not check other addresses (%s)",
    async (path) => {
      await routeRequest(request(path));
      expect(isMissingDetailPage).not.toHaveBeenCalled();
    }
  );

  it("throttles organisation pages like the other browse pages, before any read", async () => {
    const headers = { "x-forwarded-for": "203.0.113.77" };
    let last = 0;
    for (let i = 0; i < 121; i++)
      last = (await routeRequest(request("/organisation/some-org", { headers }))).status;
    expect(last).toBe(429);
    expect(isMissingDetailPage).toHaveBeenCalledTimes(120);
  });

  it("counts prefetches of the market pages in their own larger allowance", async () => {
    const prefetch = {
      "x-forwarded-for": "203.0.113.79",
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      rsc: "1",
    };
    // Scrolling prefetches stay well inside the allowance...
    for (let i = 0; i < 150; i++)
      expect(
        (await routeRequest(request("/mzansi-market", { headers: prefetch }))).status
      ).not.toBe(429);
    // ...but sending prefetch headers never removes the cap.
    let status = 0;
    for (let i = 0; i < 151; i++)
      status = (await routeRequest(request("/mzansi-market", { headers: prefetch }))).status;
    expect(status).toBe(429);
  });

  it("counts page loads of the market pages, not the app's own prefetches", async () => {
    const prefetch = {
      "x-forwarded-for": "203.0.113.78",
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      rsc: "1",
    };
    for (let i = 0; i < 100; i++)
      expect(
        (await routeRequest(request("/mzansi-market", { headers: prefetch }))).status
      ).not.toBe(429);
    const page = {
      "x-forwarded-for": "203.0.113.78",
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
    };
    let last: NextResponse | undefined;
    for (let i = 0; i < 121; i++)
      last = await routeRequest(request("/mzansi-market", { headers: page }));
    expect(last?.status).toBe(429);
    // A person sees a readable page, under a policy that allows only its styles.
    const shown = withSecurityHeaders(request("/mzansi-market", { headers: page }), last!);
    expect(shown.headers.get("Content-Type")).toContain("text/html");
    expect(shown.headers.get("Retry-After")).toBeTruthy();
    expect(shown.headers.get("Cache-Control")).toContain("no-store");
    expect(shown.headers.get("Content-Security-Policy")).toBe(BUSY_PAGE_POLICY);
    expect(await shown.text()).toContain("One moment, please");
  });

  it("renders the 404 page with the normal page policy, nonce and CSRF token", async () => {
    isMissingDetailPage.mockResolvedValue(true);
    const response = await middleware(
      request(`/listing/${POST}`, { headers: { accept: "text/html" } })
    );
    expect(response.status).toBe(404);
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(
      `/listing/${POST}`
    );
    const csp = response.headers.get("Content-Security-Policy") ?? "";
    expect(csp).not.toContain("default-src 'none'");
    expect(csp).toContain("default-src 'self'");
    expect(response.headers.get("x-middleware-request-x-current-pathname")).toBe(
      `/listing/${POST}`
    );
    expect(response.headers.get("x-middleware-request-x-csrf-token")).toBeTruthy();
    // Marked, so a server that fetches the rewrite again cannot loop.
    expect(response.headers.get("x-middleware-request-x-vm-rewritten")).toBe("1");
    expect(response.headers.get("set-cookie")).toContain("vm_csrf=");
    // A page load never issues the view-and-like identifier: only the
    // Turnstile-checked /api/engagement/viewer route sets a signed one.
    expect(response.headers.get("set-cookie")).not.toContain("vmz_viewer");
  });
});

describe("proxy — the error page is only a redirect target", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["/error", "/error?reason=", "/error?reason=nonsense"])(
    "answers a bare visit to %s with 404, keeping the page's own design",
    async (path) => {
      const response = await routeRequest(request(path));
      expect(response.status).toBe(404);
      // Same address: the page still renders, only the status changes.
      const rewrite = new URL(response.headers.get("x-middleware-rewrite")!);
      expect(`${rewrite.pathname}${rewrite.search}`).toBe(path);
      expect(checkFoundationPageAccess).not.toHaveBeenCalled();
    }
  );

  it.each(["forbidden", "unavailable"])(
    "keeps the site's own redirect to /error?reason=%s working as before",
    async (reason) => {
      const response = await routeRequest(request(`/error?reason=${reason}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    }
  );

  it("leaves the app's own navigation to the page and never rewrites twice", async () => {
    const appFetch = await routeRequest(
      request("/error", { headers: { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" } })
    );
    expect(appFetch.status).toBe(200);
    const rewritten = await routeRequest(request("/error", { headers: { "x-vm-rewritten": "1" } }));
    expect(rewritten.status).toBe(200);
    expect(rewritten.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("does not touch other addresses that start with /error", async () => {
    const response = await routeRequest(request("/errors"));
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });
});
