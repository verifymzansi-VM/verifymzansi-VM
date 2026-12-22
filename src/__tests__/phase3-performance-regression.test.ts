/** @vitest-environment node */
import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import {
  FOUNDATION_PAGE_SESSION_HEADER,
  forwardFoundationPageSession,
  readFoundationPageSession,
  rememberFoundationPageSession,
} from "@/lib/foundation/page-session-handoff";
import { digestFoundationToken } from "@/lib/foundation/page-session-digest";
import { withSecurityHeaders } from "@/lib/middleware/security-headers";
import { createSpringValue } from "@/components/showrooms/spring-value";
import {
  readRestoredCollection,
  readRestoredPublicDetail,
} from "@/lib/foundation/marketplace-read";
import type { FoundationPublicApi } from "@/lib/foundation/public-api";
import { RateLimiterDO } from "../../workers/rate-limiter";

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !["node_modules", ".next"].includes(entry.name)) {
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makeFakeJwt(iss: string, sub: string, sessionId: string) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      role: "authenticated",
      iss,
      sub,
      exp: Math.floor(Date.now() / 1000) + 3600,
      session_id: sessionId,
      aal: "aal1",
      amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }],
    })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("Phase 3 performance regressions & benchmarks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("#1: protected GET API routes reuse signed middleware handoff without duplicate GoTrue calls, while POST ignores it", async () => {
    const prevSecret = process.env.HMAC_SECRET;
    process.env.HMAC_SECRET = "0123456789abcdef".repeat(4); // secret-scan: allow deterministic fixture
    try {
      const url = "https://gntzjtuncsyefujajmjy.supabase.co";
      const key = "sb_publishable_" + "0".repeat(24);
      const accountId = "11111111-1111-4111-8111-111111111111";
      const sessionId = "22222222-2222-4222-8222-222222222222";
      const token = makeFakeJwt(`${url}/auth/v1`, accountId, sessionId);
      const account = {
        version: 1 as const,
        account_id: accountId,
        email: "member@example.com",
        phone: "+27821234567",
        profile: {
          display_name: "Test Member",
          public_name: "Test M.",
          bio: null,
          avatar_object_id: null,
          legal_first_name: "Test",
          legal_last_name: "Member",
          legal_name_locked: true,
          identity_verified: true,
          revision: 1,
          updated_at: "2026-01-01T00:00:00Z",
        },
        totp_enrolled: false,
        staff: null,
      };
      const user = {
        id: accountId,
        email: "member@example.com",
        is_anonymous: false,
        aud: "authenticated",
        app_metadata: {},
        user_metadata: {},
        created_at: "2026-01-01T00:00:00Z",
      };

      const seedReq = new NextRequest("https://verifymzansi.com/api/notifications");
      await rememberFoundationPageSession(seedReq, {
        tokenDigest: await digestFoundationToken(token),
        account: account as never,
        user: user as never,
      });
      const forwarded = forwardFoundationPageSession(seedReq, NextResponse.next());
      const handoff = forwarded.headers.get(
        `x-middleware-request-${FOUNDATION_PAGE_SESSION_HEADER}`
      );
      expect(handoff).toBeTruthy();
      expect(await readFoundationPageSession(handoff, token)).not.toBeNull();

      const cookieValue = `base64-${Buffer.from(JSON.stringify({ access_token: token })).toString("base64url")}`;
      const cookieHeader = `sb-gntzjtuncsyefujajmjy-auth-token=${cookieValue}`;
      const fetcher = vi.fn(async () => new Response(JSON.stringify({}), { status: 401 }));

      const conn = { url, expectedProjectRef: "gntzjtuncsyefujajmjy", publishableKey: key };
      const getReq = new NextRequest("https://verifymzansi.com/api/notifications", {
        method: "GET",
        headers: {
          cookie: cookieHeader,
          [FOUNDATION_PAGE_SESSION_HEADER]: handoff!,
        },
      });
      const getCtx = createFoundationRouteContext(conn, getReq, fetcher);
      const handedCaller = await getCtx.authenticateCaller();
      expect(handedCaller.accountId).toBe(accountId);
      expect(handedCaller.account?.account_id).toBe(accountId);
      // Zero GoTrue network round-trips on GET handoff!
      expect(fetcher).not.toHaveBeenCalled();

      // POST must ignore the handoff header and attempt GoTrue verification
      const postReq = new NextRequest("https://verifymzansi.com/api/notifications", {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          [FOUNDATION_PAGE_SESSION_HEADER]: handoff!,
        },
      });
      const postCtx = createFoundationRouteContext(conn, postReq, fetcher);
      await expect(postCtx.authenticateCaller()).rejects.toThrow();
    } finally {
      if (prevSecret === undefined) delete process.env.HMAC_SECRET;
      else process.env.HMAC_SECRET = prevSecret;
    }
  });

  it("#2: preserves route-owned Cache-Control for avatar and 6 public org APIs while keeping private/invite APIs no-store", () => {
    const publicCacheable = [
      "/api/profile/avatar/11111111-1111-4111-8111-111111111111",
      "/api/organisations/affiliations",
      "/api/foundation/organisations",
      "/api/foundation/organisations/badges",
      "/api/foundation/organisations/showcases",
      "/api/foundation/organisations/sponsored",
      "/api/foundation/organisations/seda-gauteng",
    ];
    for (const p of publicCacheable) {
      const res = withSecurityHeaders(
        new NextRequest(`https://verifymzansi.com${p}`),
        NextResponse.next()
      );
      expect(
        res.headers.get("Cache-Control"),
        `middleware should not force no-store on ${p}`
      ).toBeNull();
    }

    const noStore = [
      "/api/foundation/organisations/invites/preview",
      "/api/foundation/organisations/invites",
      "/api/foundation/organisations/mine",
      "/api/foundation/organisations/applications",
      "/api/foundation/organisations/sponsorships",
      "/api/account",
      "/api/notifications",
      "/api/billing/checkout",
      "/api/media/held/post/key",
    ];
    for (const p of noStore) {
      const res = withSecurityHeaders(
        new NextRequest(`https://verifymzansi.com${p}`),
        NextResponse.next()
      );
      expect(res.headers.get("Cache-Control"), `middleware should force no-store on ${p}`).toMatch(
        /no-store/
      );
    }

    // Verify next.config.js exclusion regex aligns with middleware policy
    const nextConfigSrc = fs.readFileSync(path.join(process.cwd(), "next.config.js"), "utf8");
    const match = nextConfigSrc.match(/source:\s*"(\/api\/:path\([^"]+\))"/);
    expect(match).toBeTruthy();
    const innerPattern = match![1]!.replace(/^\/api\/:path\(/, "").replace(/\)$/, "");
    const re = new RegExp(`^${innerPattern}$`);
    for (const p of publicCacheable) {
      const sub = p.slice("/api/".length);
      expect(re.test(sub), `next.config.js should exclude ${p}`).toBe(false);
    }
    for (const p of noStore) {
      const sub = p.slice("/api/".length);
      expect(re.test(sub), `next.config.js should still no-store ${p}`).toBe(true);
    }
  });

  it("#3: readRestoredPublicDetail runs Wave 2 RPCs concurrently and readRestoredCollection skips stickers/engagement when disabled", async () => {
    const postId = "11111111-1111-4111-8111-111111111111";
    const delayMs = 25;
    const calls: string[] = [];
    let inFlight = 0;
    let maxConcurrent = 0;

    const mockApi = {
      rpc: vi.fn(async (name: string) => {
        calls.push(name);
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        try {
          await new Promise((r) => setTimeout(r, delayMs));
          if (name === "get_public_post") {
            return {
              data: {
                id: postId,
                kind: "listing",
                area: "market",
                category: "electronics",
                activity: null,
                title: "Phone",
                description: "Great phone",
                price_mode: "amount",
                price_negotiable: false,
                price_cents: "100000",
                province: "gauteng",
                city: "johannesburg",
                locality: "Johannesburg, Gauteng",
                condition: "good",
                published_at: "2026-01-01T00:00:00Z",
                visible_until: "2026-02-01T00:00:00Z",
                event_window: null,
                media: [],
                seller: {
                  public_name: "Thabo D.",
                  avatar_object_key: null,
                  identity_verified: true,
                },
              },
              error: null,
            };
          }
          if (name === "get_public_contact_channels") {
            return { data: ["call"], error: null };
          }
          if (name === "search_post_cards") {
            return {
              data: {
                presentation_contract: "restored-public-v1",
                sort: "newest",
                total: 1,
                facets: { categories: { electronics: 1 } },
                next_cursor: null,
                items: [
                  {
                    id: postId,
                    kind: "listing",
                    area: "market",
                    category: "electronics",
                    activity: null,
                    title: "Phone",
                    summary: "Great phone",
                    score: null,
                    price_mode: "amount",
                    price_negotiable: false,
                    price_cents: "100000",
                    province: "gauteng",
                    city: "johannesburg",
                    locality: "Johannesburg, Gauteng",
                    condition: "good",
                    published_at: "2026-01-01T00:00:00Z",
                    preview: { image_key: null, video_key: null },
                    presentation: {
                      business_type: null,
                      event_window: null,
                      frontend: { data: {}, media: [] },
                    },
                  },
                ],
              },
              error: null,
            };
          }
          if (name === "get_public_post_engagement") {
            return { data: [{ post_id: postId, views: 5, likes: 2 }], error: null };
          }
          return { data: [], error: null };
        } finally {
          inFlight -= 1;
        }
      }),
    } as unknown as FoundationPublicApi;

    const detail = await readRestoredPublicDetail(mockApi, postId);

    expect(detail?.id).toBe(postId);
    expect(detail?.contact_channels).toEqual(["call"]);
    // Wave 2 runs contact channels, presented card, and engagement concurrently (was sequential).
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);

    // Collection with withStickers:false, withEngagement:false skips both follow-up RPCs
    calls.length = 0;
    const collection = await readRestoredCollection(
      mockApi,
      "listings",
      new URLSearchParams({ limit: "8" }),
      { withStickers: false, withEngagement: false }
    );
    expect(collection.rows).toHaveLength(1);
    expect(calls).toEqual(["search_post_cards"]);
  });

  it("#4a/#4b/#4c/#10: static bundle invariants hold across client components and dashboard layout", () => {
    const srcFiles = walkFiles(path.join(process.cwd(), "src"));
    const clientCsrfViolations: string[] = [];
    const framerImports: string[] = [];

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      const isClient = /^["']use client["']/.test(content.trimStart());
      if (isClient && /from\s+["']@\/lib\/utils\/csrf["']/.test(content)) {
        clientCsrfViolations.push(path.relative(process.cwd(), file));
      }
      if (/from\s+["']framer-motion["']/.test(content)) {
        framerImports.push(path.relative(process.cwd(), file));
      }
    }

    expect(clientCsrfViolations).toEqual([]);
    expect(framerImports).toEqual([]);

    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    expect(pkg.dependencies["framer-motion"]).toBeUndefined();

    // Card & home preview components decoupled from heavy categories/listing-facts
    const businessPreview = fs.readFileSync(
      path.join(process.cwd(), "src/components/home/business-preview-card.tsx"),
      "utf8"
    );
    expect(businessPreview).not.toContain("@/lib/constants/categories");

    const listingCard = fs.readFileSync(
      path.join(process.cwd(), "src/components/listings/listing-card.tsx"),
      "utf8"
    );
    expect(listingCard).not.toContain("@/lib/presentation/listing-facts");

    // Business detail components decoupled from business-type-details / business-form
    for (const rel of [
      "src/components/business/layouts/business-layout-router.tsx",
      "src/components/business/shared/business-details-accordion.tsx",
      "src/components/business/business-detail-content.tsx",
    ]) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(content, rel).not.toContain("@/lib/forms/business-type-details");
      expect(content, rel).not.toContain("@/lib/forms/business-form");
    }

    // Dashboard layout is a Server Component (no "use client", no browser Supabase client, no Zod parse)
    const dashboardLayout = fs.readFileSync(
      path.join(process.cwd(), "src/app/dashboard/layout.tsx"),
      "utf8"
    );
    expect(dashboardLayout.trimStart().startsWith('"use client"')).toBe(false);
    expect(dashboardLayout).not.toContain("parseOwnerDashboard");
  });

  it("#4b: createSpringValue settles smoothly and supports stop/unsubscribe", () => {
    const frames: FrameRequestCallback[] = [];
    let nextId = 1;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return nextId++;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const sv = createSpringValue(0);
    const changes: number[] = [];
    const unsub = sv.on("change", () => changes.push(sv.get()));

    sv.springTo(1, { velocity: 2 });
    let now = 16;
    for (let i = 0; i < 120 && frames.length > 0; i++) {
      const cb = frames.shift()!;
      now += 16;
      cb(now);
    }

    expect(sv.get()).toBe(1);
    expect(changes.length).toBeGreaterThan(5);
    unsub();
    sv.set(0.5);
    expect(changes[changes.length - 1]).toBe(1);
  });

  it("#12: RateLimiterDO performs a single storage.get pass per tier (not two)", async () => {
    const store = new Map<string, unknown>();
    const getSpy = vi.fn(async (keyOrKeys: string | string[]) => {
      if (Array.isArray(keyOrKeys)) {
        const result = new Map<string, unknown>();
        for (const key of keyOrKeys) {
          if (store.has(key)) result.set(key, store.get(key));
        }
        return result;
      }
      return store.get(keyOrKeys);
    });
    const putSpy = vi.fn(
      async (keyOrEntries: string | Record<string, unknown>, value?: unknown) => {
        if (typeof keyOrEntries === "string") {
          store.set(keyOrEntries, value);
          return;
        }
        for (const [entryKey, entryValue] of Object.entries(keyOrEntries)) {
          store.set(entryKey, entryValue);
        }
      }
    );
    const setAlarmSpy = vi.fn(async () => undefined);
    const deleteAllSpy = vi.fn(async () => store.clear());

    const doInstance = new RateLimiterDO({
      storage: {
        get: getSpy,
        put: putSpy,
        setAlarm: setAlarmSpy,
        deleteAll: deleteAllSpy,
      },
    } as never);

    const res = await doInstance.fetch(
      new Request("https://rate-limiter.internal/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checks: [
            { key: "k:60", limit: 10, ttl: 60 },
            { key: "k:3600", limit: 100, ttl: 3600 },
            { key: "k:86400", limit: 500, ttl: 86400 },
          ],
        }),
      })
    );

    expect(res.status).toBe(200);
    // 3 tiers -> batched into 1 storage.get(keys) and 1 storage.put(entries) call.
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("9");
  });

  it("#13: viewer, video-mode, showroom, home and emblem CSS are split out of root globals.css", () => {
    const globals = fs.readFileSync(path.join(process.cwd(), "src/styles/globals.css"), "utf8");
    const viewer = fs.readFileSync(path.join(process.cwd(), "src/styles/viewer.css"), "utf8");
    const videoMode = fs.readFileSync(
      path.join(process.cwd(), "src/styles/video-mode.css"),
      "utf8"
    );
    const showroom = fs.readFileSync(path.join(process.cwd(), "src/styles/showroom.css"), "utf8");
    const home = fs.readFileSync(path.join(process.cwd(), "src/styles/home.css"), "utf8");
    const emblem = fs.readFileSync(path.join(process.cwd(), "src/styles/emblem.css"), "utf8");

    expect(globals).not.toContain("[data-viewer-theme]");
    expect(globals).not.toContain(".vm-stage");
    expect(globals).not.toContain(".showroom-viewport");
    expect(globals).not.toContain(".home-rail-title");
    expect(globals).not.toContain(".emblem-shield");

    expect(viewer).toContain("[data-viewer-theme]");
    expect(viewer).toContain(".viewer-rail-action");
    expect(videoMode).toContain(".vm-stage");
    expect(showroom).toContain(".showroom-viewport");
    expect(home).toContain(".home-rail-title");
    expect(emblem).toContain(".emblem-shield");
  });
});
