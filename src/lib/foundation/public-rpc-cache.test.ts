/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { createCachedPublicRpcFetch, PUBLIC_RPC_CACHE_TTL_SECONDS } from "./public-rpc-cache";

vi.mock("server-only", () => ({}));

function memoryCache() {
  const entries = new Map<string, Response>();
  const match = vi.fn(async (request: RequestInfo | URL) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const hit = entries.get(key);
    return hit ? hit.clone() : undefined;
  });
  const put = vi.fn(async (request: RequestInfo | URL, response: Response) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    entries.set(key, response.clone());
  });
  return { cache: { match, put }, entries, match, put };
}

const PUBLISHABLE_KEY = "test-public-key";
const URL_BASE = "https://gntzjtuncsyefujajmjy.supabase.co/rest/v1/rpc";

const rpcInit = (
  body?: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): RequestInit => ({
  method: "POST",
  headers: {
    apikey: PUBLISHABLE_KEY,
    Authorization: `Bearer ${PUBLISHABLE_KEY}`,
    "Content-Type": "application/json",
    "Accept-Profile": "api",
    "Content-Profile": "api",
    ...extraHeaders,
  },
  body: body ? JSON.stringify(body) : "{}",
});

describe("createCachedPublicRpcFetch", () => {
  it("caches allow-listed public RPC responses and normalizes JSON key order", async () => {
    const { cache, put } = memoryCache();
    const inner = vi.fn(async () => Response.json({ items: [{ id: "1" }] }, { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache, waitUntil: null });

    const first = await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { limit: 8, area: "market" } })
    );
    const second = await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { area: "market", limit: 8 } })
    );

    expect(inner).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(await first.json()).toEqual({ items: [{ id: "1" }] });
    expect(await second.json()).toEqual({ items: [{ id: "1" }] });
    const storedKey = put.mock.calls[0]![0] as Request;
    expect(storedKey.url).toMatch(
      /^https:\/\/verifymzansi\.com\/__internal\/public-rpc-cache\/v1\/search_post_cards\/[a-f0-9]{64}$/
    );
    const stored = put.mock.calls[0]![1] as Response;
    expect(stored.headers.get("cache-control")).toBe(
      `public, max-age=${PUBLIC_RPC_CACHE_TTL_SECONDS.search_post_cards}`
    );
  });

  it("bypasses cache for non-allow-listed RPCs and user-authenticated requests", async () => {
    const { cache, put } = memoryCache();
    const inner = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache, waitUntil: null });

    await cachedFetch(`${URL_BASE}/preview_organisation_invite`, rpcInit({}));
    await cachedFetch(`${URL_BASE}/preview_organisation_invite`, rpcInit({}));
    await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { limit: 1 } }, { Authorization: "Bearer user-jwt-token" })
    );
    await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { limit: 1 } }, { Authorization: "Bearer user-jwt-token" })
    );

    expect(inner).toHaveBeenCalledTimes(4);
    expect(put).not.toHaveBeenCalled();
  });

  it("caches corrected public RPC names including stickers, catalogues, storefront, and signup mode", async () => {
    const { cache, put } = memoryCache();
    const inner = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache, waitUntil: null });

    for (const rpc of [
      "get_public_frontend_business_seen",
      "get_public_frontend_business_cipc",
      "get_public_frontend_business_affiliations",
      "get_post_engagement",
      "reference_catalog",
      "billing_catalogue",
      "get_public_contact_channels",
      "get_public_storefront",
      "public_post_affiliations",
      "search_posts",
      "get_payment_limits",
      "get_vat_registration",
      "get_signup_mode",
    ]) {
      await cachedFetch(`${URL_BASE}/${rpc}`, rpcInit({}));
      await cachedFetch(`${URL_BASE}/${rpc}`, rpcInit({}));
    }

    expect(inner).toHaveBeenCalledTimes(13);
    expect(put).toHaveBeenCalledTimes(13);
  });

  it("never caches non-200 responses or null entity lookups", async () => {
    const { cache, put } = memoryCache();
    const inner = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ code: "57014" }, { status: 500 }))
      .mockResolvedValueOnce(
        new Response("null", { status: 200, headers: { "Content-Type": "application/json" } })
      )
      .mockResolvedValueOnce(Response.json({ id: "post-1" }, { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache, waitUntil: null });

    expect(
      (await cachedFetch(`${URL_BASE}/showroom_feed`, rpcInit({ p_request: { showroom: "home" } })))
        .status
    ).toBe(500);
    expect(
      await (await cachedFetch(`${URL_BASE}/get_public_post`, rpcInit({ p_id: "post-1" }))).json()
    ).toBeNull();
    expect(
      await (await cachedFetch(`${URL_BASE}/get_public_post`, rpcInit({ p_id: "post-1" }))).json()
    ).toEqual({ id: "post-1" });
    expect(
      await (await cachedFetch(`${URL_BASE}/get_public_post`, rpcInit({ p_id: "post-1" }))).json()
    ).toEqual({ id: "post-1" });

    expect(inner).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("uses waitUntil for background cache puts and fails open on cache errors", async () => {
    const waitUntil = vi.fn();
    const failingCache = {
      match: vi.fn(async () => {
        throw new Error("cache read failed");
      }),
      put: vi.fn(async () => {
        throw new Error("cache write failed");
      }),
    };
    const inner = vi.fn(async () => Response.json([{ slug: "org-1" }], { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache: failingCache, waitUntil });

    const response = await cachedFetch(`${URL_BASE}/public_organisation_directory`, rpcInit());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ slug: "org-1" }]);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
  });

  it("passes straight through when no Worker cache is present", async () => {
    const inner = vi.fn(async () => Response.json({ items: [] }, { status: 200 }));
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache: null });

    await cachedFetch(`${URL_BASE}/showroom_feed`, rpcInit({ p_request: { showroom: "home" } }));
    await cachedFetch(`${URL_BASE}/showroom_feed`, rpcInit({ p_request: { showroom: "home" } }));
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it("bypasses cache without rejecting when request or response exceeds cache size thresholds", async () => {
    const { cache, put } = memoryCache();
    const hugeResponse = JSON.stringify({ pad: "a".repeat(600 * 1024) });
    const inner = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ok: true }, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(hugeResponse, { status: 200, headers: { "Content-Type": "application/json" } })
      );
    const cachedFetch = createCachedPublicRpcFetch(inner, { cache, waitUntil: null });

    const bigReq = await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { pad: "x".repeat(9 * 1024) } })
    );
    expect(bigReq.status).toBe(200);

    const bigRes = await cachedFetch(
      `${URL_BASE}/search_post_cards`,
      rpcInit({ p_request: { limit: 1 } })
    );
    expect(bigRes.status).toBe(200);
    expect(put).not.toHaveBeenCalled();
  });
});
