/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import {
  createFoundationRequestApi,
  createFoundationRequestCaller,
  readFoundationRequestCaller,
} from "./request-api";
import { createFoundationRouteContext } from "./request-route";
import { NextRequest, NextResponse } from "next/server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  url: "https://abcdefghijklmnopqrst.supabase.co",
  expectedProjectRef: "abcdefghijklmnopqrst",
  publishableKey: "sb_publishable_synthetic",
};
const token = (n = 1, overrides: Record<string, unknown> = {}) =>
  [
    Buffer.from('{"alg":"ES256"}').toString("base64url"),
    Buffer.from(
      JSON.stringify({
        role: "authenticated",
        sub: id(n),
        session_id: id(n + 100),
        iss: `${config.url}/auth/v1`,
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...overrides,
      })
    ).toString("base64url"),
    "unsigned_synthetic_unit_only",
  ].join(".");
const session = (accessToken: string, n = 1, expiresAt = Math.floor(Date.now() / 1000) + 3600) => ({
  access_token: accessToken,
  refresh_token: "synthetic-refresh",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: expiresAt,
  user: { id: id(n), app_metadata: { role: "untrusted-cookie-value" } },
});
function cookieAdapter(value: unknown) {
  const jar = new Map<string, string>(
    value === null
      ? []
      : [
          [
            "sb-abcdefghijklmnopqrst-auth-token",
            "base64-" + Buffer.from(JSON.stringify(value)).toString("base64url"),
          ],
        ]
  );
  return {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: vi.fn(
      (items: Array<{ name: string; value: string }>, _headers: Record<string, string>) => {
        for (const item of items) jar.set(item.name, item.value);
      }
    ),
  };
}
const user = (n = 1, anonymous = false) => ({
  id: id(n),
  aud: "authenticated",
  email_confirmed_at: "2026-10-01T00:00:00Z",
  is_anonymous: anonymous,
});

/** Local Auth for a password change: GoTrue's user check and the update on
 * /user, the current-password check's sign-in on /token and its sign-out. */
function passwordAuth(verifiedUser: Record<string, unknown>, expectedToken: string) {
  const checkToken = token(1, { session_id: id(199) });
  return vi.fn<typeof fetch>(async (url, init) => {
    const { pathname } = new URL(String(url));
    if (pathname === "/auth/v1/token")
      return Response.json({ access_token: checkToken, user: { id: id(1) } });
    if (pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
    expect(pathname).toBe("/auth/v1/user");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${expectedToken}`);
    return Response.json(verifiedUser);
  });
}
const paths = (fetcher: ReturnType<typeof vi.fn<typeof fetch>>) =>
  fetcher.mock.calls.map(
    (call) => `${call[1]?.method ?? "GET"} ${new URL(String(call[0])).pathname}`
  );

it("pins password updates to the verified MFA token even if cookie state changes afterwards", async () => {
  vi.stubEnv("FOUNDATION_SUPABASE_SECRET_KEY", "sb_secret_synthetic_unit_only");
  try {
    const candidate = token(1, {
      aal: "aal2",
      amr: [
        { method: "password", timestamp: Math.floor(Date.now() / 1000) - 600 },
        { method: "totp", timestamp: Math.floor(Date.now() / 1000) - 590 },
      ],
    });
    const jar = cookieAdapter({
      ...session(candidate),
      user: { ...session(candidate).user, email: "cookie-claim@example.invalid" },
    });
    const fetcher = passwordAuth(
      {
        ...user(1),
        email: "member@example.invalid",
        factors: [{ id: id(300), factor_type: "totp", status: "verified" }],
      },
      candidate
    );
    const caller = await createFoundationRequestCaller(config, jar, fetcher);
    await jar.setAll(
      [
        {
          name: "sb-abcdefghijklmnopqrst-auth-token",
          value:
            "base64-" + Buffer.from(JSON.stringify(session(token(2), 2))).toString("base64url"),
        },
      ],
      {}
    );
    await caller.updatePassword("synthetic-current-password", "synthetic-next-password", () =>
      Promise.resolve()
    );
    expect(paths(fetcher)).toEqual([
      "GET /auth/v1/user",
      "POST /auth/v1/token",
      "POST /auth/v1/logout",
      "PUT /auth/v1/user",
    ]);
    // The current password is checked for GoTrue's own record of the address,
    // never the cookie's copy of the user.
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      email: "member@example.invalid",
      password: "synthetic-current-password",
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ["a verified authenticator and a session without its step", "aal1", "verified", false],
  ["a verified authenticator and no aal claim", undefined, "verified", false],
  ["a verified authenticator and a session with its step", "aal2", "verified", true],
  ["only an unverified authenticator", "aal1", "unverified", true],
] as const)(
  "checks a password only where Auth would allow the change: %s",
  async (_label, aal, status, allowed) => {
    vi.stubEnv("FOUNDATION_SUPABASE_SECRET_KEY", "sb_secret_synthetic_unit_only");
    try {
      const amr = [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 600 }];
      const candidate = token(1, aal ? { aal, amr } : { amr });
      const fetcher = passwordAuth(
        {
          ...user(1),
          email: "member@example.invalid",
          factors: [{ id: id(300), factor_type: "totp", status }],
        },
        candidate
      );
      const caller = await createFoundationRequestCaller(
        config,
        cookieAdapter(session(candidate)),
        fetcher
      );
      const charge = vi.fn(() => Promise.resolve());
      const outcome = caller
        .updatePassword("synthetic-current-password", "synthetic-next-password", charge)
        .then(
          () => "updated",
          (error: unknown) => error
        );
      if (allowed) {
        expect(await outcome).toBe("updated");
        expect(paths(fetcher)).toContain("POST /auth/v1/token");
      } else {
        expect(await outcome).toMatchObject({ status: 403, reason: "mfa_required" });
        expect(charge).not.toHaveBeenCalled();
        expect(paths(fetcher)).toEqual(["GET /auth/v1/user"]);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  }
);

it.each([
  [
    "signed in with a password over 24 hours ago",
    [{ method: "password", timestamp: -24 * 3600 - 60 }],
  ],
  ["opened without a sign-in method", [{ method: "otp", timestamp: -60 }]],
  ["without a readable sign-in record", undefined],
] as const)("asks a session %s to sign in again before any password check", async (_label, amr) => {
  vi.stubEnv("FOUNDATION_SUPABASE_SECRET_KEY", "sb_secret_synthetic_unit_only");
  try {
    const now = Math.floor(Date.now() / 1000);
    const candidate = token(
      1,
      amr ? { amr: amr.map((entry) => ({ ...entry, timestamp: now + entry.timestamp })) } : {}
    );
    const fetcher = passwordAuth({ ...user(1), email: "member@example.invalid" }, candidate);
    const caller = await createFoundationRequestCaller(
      config,
      cookieAdapter(session(candidate)),
      fetcher
    );
    const charge = vi.fn(() => Promise.resolve());
    await expect(
      caller.updatePassword("synthetic-current-password", "synthetic-next-password", charge)
    ).rejects.toMatchObject({ status: 401, reason: "reauthentication" });
    expect(charge).not.toHaveBeenCalled();
    expect(paths(fetcher)).toEqual(["GET /auth/v1/user"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("pins email changes to the verified token even if cookie state changes afterwards", async () => {
  const candidate = token(1);
  const jar = cookieAdapter(session(candidate));
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(new URL(String(url)).pathname).toBe("/auth/v1/user");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${candidate}`);
    return Response.json(user(1));
  });
  const caller = await createFoundationRequestCaller(config, jar, fetcher);
  await jar.setAll(
    [
      {
        name: "sb-abcdefghijklmnopqrst-auth-token",
        value: "base64-" + Buffer.from(JSON.stringify(session(token(2), 2))).toString("base64url"),
      },
    ],
    {}
  );
  await caller.changeEmail("next@example.invalid", "https://verifymzansi.com/auth/callback");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1]?.method).toBe("PUT");
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).email).toBe("next@example.invalid");
});

it("derives recovery only from the exact GoTrue-verified token, never cookie user metadata", async () => {
  const now = Math.floor(Date.now() / 1000);
  const sid = id(101);
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(user(1)));
  const recovery = await readFoundationRequestCaller(
    config,
    cookieAdapter(session(token(1, { amr: [{ method: "recovery", timestamp: now }] }))),
    fetcher
  );
  expect(recovery.recovery).toEqual({ sessionId: sid, issuedAt: now });
  expect(recovery.openedByRecovery).toBe(true);
  // Past the hour the recovery claim lapses, but the session stays marked.
  const old = await readFoundationRequestCaller(
    config,
    cookieAdapter(session(token(1, { amr: [{ method: "recovery", timestamp: now - 7200 }] }))),
    fetcher
  );
  expect(old.recovery).toBeNull();
  expect(old.openedByRecovery).toBe(true);
  const forgedCookie = {
    ...session(token()),
    user: { ...user(1), amr: [{ method: "recovery", timestamp: now }], recovery: true },
  };
  const forged = await readFoundationRequestCaller(config, cookieAdapter(forgedCookie), fetcher);
  expect(forged.recovery).toBeNull();
  expect(forged.openedByRecovery).toBe(false);
});

it("derives the sign-in time only from the exact GoTrue-verified token", async () => {
  const now = Math.floor(Date.now() / 1000);
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(user(1)));
  const signedIn = await readFoundationRequestCaller(
    config,
    cookieAdapter(
      session(
        token(1, {
          amr: [
            { method: "totp", timestamp: now - 5 },
            { method: "oauth", timestamp: now - 900 },
          ],
        })
      )
    ),
    fetcher
  );
  expect(signedIn.signedInAt).toBe(now - 900);
  expect(signedIn.signedInWithPassword).toBe(false);
  expect(signedIn.authenticatorAt).toBe(now - 5);
  const withPassword = await readFoundationRequestCaller(
    config,
    cookieAdapter(session(token(1, { amr: [{ method: "password", timestamp: now - 7200 }] }))),
    fetcher
  );
  expect(withPassword.signedInWithPassword).toBe(true);
  expect(withPassword.signedInAt).toBe(now - 7200);
  // A recovery link is no sign-in, and a cookie's user object is no proof.
  const recovery = await readFoundationRequestCaller(
    config,
    cookieAdapter(session(token(1, { amr: [{ method: "recovery", timestamp: now }] }))),
    fetcher
  );
  expect(recovery.signedInAt).toBeNull();
  const forged = await readFoundationRequestCaller(
    config,
    cookieAdapter({
      ...session(token()),
      user: { ...user(1), amr: [{ method: "oauth", timestamp: now }] },
    }),
    fetcher
  );
  expect(forged.signedInAt).toBeNull();
});

it("reads a near-expiry page token without consuming its refresh token or writing cookies", async () => {
  const expires = Math.floor(Date.now() / 1000) + 30;
  const candidate = token(1, { exp: expires });
  const jar = cookieAdapter(session(candidate, 99, expires));
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(new URL(String(url)).pathname).toBe("/auth/v1/user");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${candidate}`);
    return Response.json(user(1));
  });
  const verified = await readFoundationRequestCaller(config, jar, fetcher);
  expect(verified.accountId).toBe(id(1));
  expect(verified.user.id).toBe(id(1));
  expect(Object.keys(verified.api)).toEqual(["rpc"]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(jar.setAll).not.toHaveBeenCalled();
});

it("assembles SDK session chunks for verification without trusting the embedded user", async () => {
  const candidate = token();
  const encoded =
    "base64-" + Buffer.from(JSON.stringify(session(candidate, 99))).toString("base64url");
  const chunks = encoded.match(/.{1,64}/g)!;
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(user(1)));
  const verified = await readFoundationRequestCaller(
    config,
    {
      getAll: () =>
        chunks.map((value, index) => ({
          name: `sb-abcdefghijklmnopqrst-auth-token.${index}`,
          value,
        })),
    },
    fetcher
  );
  expect(verified.user.id).toBe(id(1));
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("does not refresh an expired token from a read-only page", async () => {
  const expires = Math.floor(Date.now() / 1000) - 10;
  const jar = cookieAdapter(session(token(1, { exp: expires }), 1, expires));
  const fetcher = vi.fn<typeof fetch>();
  await expect(readFoundationRequestCaller(config, jar, fetcher)).rejects.toMatchObject({
    status: 401,
  });
  expect(fetcher).not.toHaveBeenCalled();
  expect(jar.setAll).not.toHaveBeenCalled();
});

it("ignores retired-project and pending-verification cookies in page reads", async () => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(
    readFoundationRequestCaller(
      config,
      {
        getAll: () => [
          { name: "sb-tnygdgormnofpgjknlhr-auth-token", value: "source" },
          { name: "sb-abcdefghijklmnopqrst-auth-token-code-verifier", value: "pending" },
        ],
      },
      fetcher
    )
  ).rejects.toMatchObject({ status: 401 });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([401, 503])("read-only pages fail closed when GoTrue returns %s", async (status) => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ message: "Unavailable" }, { status })
  );
  await expect(
    readFoundationRequestCaller(config, cookieAdapter(session(token())), fetcher)
  ).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("does not mistake an unavailable cookie store for a valid or anonymous page session", async () => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(
    readFoundationRequestCaller(
      config,
      {
        getAll: () => {
          throw new Error("Cookie store unavailable");
        },
      },
      fetcher
    )
  ).rejects.toMatchObject({ status: 503 });
  expect(fetcher).not.toHaveBeenCalled();
});

it("verifies exact caller tokens with real SSR/SDK transport and isolates concurrent requests", async () => {
  const tokens = [token(1), token(2)];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const target = new URL(String(url));
    expect(target.origin).toBe(config.url);
    expect(init).toMatchObject({ cache: "no-store", credentials: "omit", redirect: "error" });
    const headers = new Headers(init?.headers);
    expect(headers.get("apikey")).toBe(config.publishableKey);
    expect(headers.has("cookie")).toBe(false);
    const index = tokens.indexOf(headers.get("authorization")!.slice(7));
    expect(index).toBeGreaterThanOrEqual(0);
    if (target.pathname === "/auth/v1/user") return Response.json(user(index + 1));
    expect(target.pathname).toBe("/rest/v1/rpc/staff_identity_history");
    expect(init?.method).toBe("POST");
    expect(headers.get("content-profile")).toBe("api");
    return Response.json({ caller: index + 1 });
  });
  const apis = await Promise.all(
    tokens.map((value, i) =>
      // The user embedded in the cookie is deliberately wrong: only GoTrue is trusted.
      createFoundationRequestApi(config, cookieAdapter(session(value, i + 10)), fetcher)
    )
  );
  expect(apis.map(Object.keys)).toEqual([["rpc"], ["rpc"]]);
  const results = await Promise.all(
    apis.map((api) => api.rpc("staff_identity_history", { p_owner: id(20) }, { get: false }))
  );
  expect(results.map((result) => result.data)).toEqual([{ caller: 1 }, { caller: 2 }]);
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it.each([
  token(1, { iss: "https://other.supabase.co/auth/v1" }),
  token(1, { role: "service_role" }),
  token(1, { sub: "invalid" }),
  token(1, { session_id: "invalid" }),
  token(1, { exp: 1 }),
  "sb_secret_synthetic",
  "malformed",
])("rejects wrong issuer, identity, role or expiry before Auth HTTP %#", async (value) => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(
    createFoundationRequestApi(config, cookieAdapter(session(value)), fetcher)
  ).rejects.toThrow("A verified foundation account session is required");
  expect(fetcher).not.toHaveBeenCalled();
});

it("rejects missing sessions without an Auth or data request", async () => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(createFoundationRequestApi(config, cookieAdapter(null), fetcher)).rejects.toThrow(
    "A verified foundation account session is required"
  );
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  [401, 401],
  [403, 401],
  [422, 401],
  [429, 503],
  [503, 503],
])(
  "distinguishes Auth denial %s from provider availability using status %s",
  async (upstream, expected) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ message: "private upstream diagnostic" }, { status: upstream })
    );
    await expect(
      createFoundationRequestApi(config, cookieAdapter(session(token())), fetcher)
    ).rejects.toMatchObject({
      status: expected,
      message: "A verified foundation account session is required",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
);

it.each(["denied", "different-user", "anonymous"])(
  "never exposes RPCs for an unverified caller: %s",
  async (kind) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      kind === "denied"
        ? Response.json({ msg: "synthetic denial" }, { status: 401 })
        : Response.json(user(kind === "different-user" ? 2 : 1, kind === "anonymous"))
    );
    await expect(
      createFoundationRequestApi(config, cookieAdapter(session(token())), fetcher)
    ).rejects.toThrow("A verified foundation account session is required");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(`${config.url}/auth/v1/user`);
  }
);

it("uses the refreshed token and forwards SSR cookie writes plus mandatory cache headers", async () => {
  const fresh = token(1, { session_id: id(300) });
  const jar = cookieAdapter(session(token(1, { exp: 1 }), 1, 1));
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const target = new URL(String(url));
    if (target.pathname === "/auth/v1/token") {
      expect(target.searchParams.get("grant_type")).toBe("refresh_token");
      return Response.json({ ...session(fresh), user: user() });
    }
    expect(target.pathname).toBe("/auth/v1/user");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${fresh}`);
    return Response.json(user());
  });
  const api = await createFoundationRequestApi(config, jar, fetcher);
  expect(Object.keys(api)).toEqual(["rpc"]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(jar.setAll).toHaveBeenCalled();
  expect(jar.setAll.mock.calls[0][1]).toMatchObject({
    "Cache-Control": expect.stringContaining("no-store"),
    Pragma: "no-cache",
    Expires: "0",
  });
  expect(
    jar.setAll.mock.calls[0][0].every(
      (item) => "options" in item && (item.options as { secure?: boolean }).secure === true
    )
  ).toBe(true);
});

it("rejects source projects and incomplete cookie adapters before inspecting cookies", async () => {
  const jar = cookieAdapter(null);
  const getAll = vi.spyOn(jar, "getAll");
  await expect(
    createFoundationRequestApi(
      {
        ...config,
        url: "https://tnygdgormnofpgjknlhr.supabase.co",
        expectedProjectRef: "tnygdgormnofpgjknlhr",
      },
      jar
    )
  ).rejects.toThrow("Unexpected foundation project identity");
  expect(getAll).not.toHaveBeenCalled();
  await expect(
    createFoundationRequestApi(config, { getAll } as unknown as Parameters<
      typeof createFoundationRequestApi
    >[1])
  ).rejects.toThrow("A complete request cookie adapter is required");
});

it("does not return an authenticated API when refreshed cookies cannot be persisted", async () => {
  const jar = cookieAdapter(session(token(1, { exp: 1 }), 1, 1));
  jar.setAll.mockImplementation(() => {
    throw new Error("Synthetic cookie write failure");
  });
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ ...session(token()), user: user() })
  );
  try {
    await expect(createFoundationRequestApi(config, jar, fetcher)).rejects.toThrow(
      "A verified foundation account session is required"
    );
    expect(
      fetcher.mock.calls.every(([url]) => new URL(String(url)).pathname === "/auth/v1/token")
    ).toBe(true);
  } finally {
    errorLog.mockRestore();
  }
});

it("route responses retain refreshed cookies, override shared caching and authenticate once", async () => {
  const fresh = token(1, { session_id: id(300) });
  const cookies = cookieAdapter(session(token(1, { exp: 1 }), 1, 1));
  const request = new NextRequest("https://verifymzansi.com/api/foundation/example", {
    headers: {
      cookie: cookies
        .getAll()
        .map(({ name, value }) => `${name}=${value}`)
        .join("; "),
    },
  });
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === "/auth/v1/token") return Response.json({ ...session(fresh), user: user() });
    expect(path).toBe("/auth/v1/user");
    return Response.json(user());
  });
  const context = createFoundationRouteContext(config, request, fetcher);
  expect(Object.keys(context)).toEqual(["authenticate", "authenticateCaller", "respond"]);
  const first = context.authenticate();
  expect(context.authenticate()).toBe(first);
  await first;
  const response = await context.respond(
    NextResponse.json({ ok: true }, { headers: { "Cache-Control": "public, max-age=3600" } })
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(response.cookies.get("sb-abcdefghijklmnopqrst-auth-token")?.value).toContain("base64-");
  expect(response.headers.get("Cache-Control")).toContain("private, no-cache, no-store");
  expect(response.headers.get("CDN-Cache-Control")).toBe("no-store");
  expect(response.headers.get("Cloudflare-CDN-Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ ok: true });
});

it("failed route refresh clears expired cookies and makes its error response uncacheable", async () => {
  const cookies = cookieAdapter(session(token(1, { exp: 1 }), 1, 1));
  const request = new NextRequest("https://verifymzansi.com/api/foundation/example", {
    headers: {
      cookie: cookies
        .getAll()
        .map(({ name, value }) => `${name}=${value}`)
        .join("; "),
    },
  });
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json(
      { code: "refresh_token_not_found", msg: "synthetic expired session" },
      { status: 400 }
    )
  );
  const context = createFoundationRouteContext(config, request, fetcher);
  await expect(context.authenticate()).rejects.toThrow(
    "A verified foundation account session is required"
  );
  const response = await context.respond(
    NextResponse.json({ error: "Sign in again" }, { status: 401 })
  );
  expect(response.status).toBe(401);
  expect(response.cookies.get("sb-abcdefghijklmnopqrst-auth-token")?.value).toBe("");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Expires")).toBe("0");
  expect(response.headers.get("Pragma")).toBe("no-cache");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("a successful change answered through the route context sends queued emails; a read does not", async () => {
  const { sendQueuedEmailsSoon } = await import("./send-queued-emails");
  const kick = vi.mocked(sendQueuedEmailsSoon);
  kick.mockClear();
  const at = (method: string) =>
    createFoundationRouteContext(
      config,
      new NextRequest("https://verifymzansi.com/api/foundation/example", { method }),
      vi.fn<typeof fetch>()
    );
  const changed = await at("POST").respond(NextResponse.json({ ok: true }));
  expect(kick).toHaveBeenCalledExactlyOnceWith(changed);
  await at("GET").respond(NextResponse.json({ ok: true }));
  await at("HEAD").respond(new NextResponse(null));
  const quiet = createFoundationRouteContext(
    config,
    new NextRequest("https://verifymzansi.com/api/analytics/events", { method: "POST" }),
    vi.fn<typeof fetch>(),
    { sendQueuedEmails: false }
  );
  await quiet.respond(new NextResponse(null, { status: 204 }));
  expect(kick).toHaveBeenCalledOnce();
});

/** Auth answers the renewal with each status in turn (the last one repeats). */
function renewalAuth(statuses: number[]) {
  let call = 0;
  return vi.fn<typeof fetch>(async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname === "/auth/v1/user") return Response.json(user(1));
    expect(pathname).toBe("/auth/v1/token");
    const status = statuses[Math.min(call++, statuses.length - 1)];
    return status === 200
      ? Response.json(session(token(1)))
      : Response.json({ code: "refused", message: "refused" }, { status });
  });
}
const expired = () => session(token(1), 1, Math.floor(Date.now() / 1000) - 60);

it("keeps the session cookies when Auth is too busy to renew them", async () => {
  const jar = cookieAdapter(expired());
  const before = jar.getAll();
  const fetcher = renewalAuth([429]);
  await expect(createFoundationRequestCaller(config, jar, fetcher)).rejects.toMatchObject({
    status: 503,
  });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(jar.setAll).not.toHaveBeenCalled();
  expect(jar.getAll()).toEqual(before);
});

it("renews the session when a busy Auth answers the next try", async () => {
  const jar = cookieAdapter(expired());
  const caller = await createFoundationRequestCaller(config, jar, renewalAuth([429, 200]));
  expect(caller.accountId).toBe(id(1));
  expect(jar.setAll).toHaveBeenCalled();
});

it("still ends a session Auth says is over", async () => {
  const jar = cookieAdapter(expired());
  const fetcher = renewalAuth([429, 400]);
  await expect(createFoundationRequestCaller(config, jar, fetcher)).rejects.toMatchObject({
    status: 401,
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(jar.setAll).toHaveBeenCalled();
});
